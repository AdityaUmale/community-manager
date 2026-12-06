import { DiscordAPIError, REST, Routes } from 'discord.js';
import { limits } from '../../config/limits';
import { DISCORD_CAPABILITIES } from '../platforms';
import {
  PlatformError,
  type CardButton,
  type CardView,
  type ChannelInfo,
  type ChannelKind,
  type GuildPlatform,
  type MemberInfo,
  type PlatformMessage,
  type SendRequest,
  type SendResult,
} from '../../ports';

const PERM_ADMINISTRATOR = 1n << 3n;
const PERM_MANAGE_GUILD = 1n << 5n;
const PERM_VIEW_CHANNEL = 1n << 10n;
const PERM_SEND_MESSAGES = 1n << 11n;
const PERM_EMBED_LINKS = 1n << 14n;
const PERM_READ_HISTORY = 1n << 16n;

/** Administrator or Manage Server: what the product treats as "can manage the guild". */
export function hasManageServer(perms: bigint): boolean {
  return (perms & (PERM_ADMINISTRATOR | PERM_MANAGE_GUILD)) !== 0n;
}

const BUTTON_STYLE = { primary: 1, secondary: 2, success: 3, danger: 4, link: 5 } as const;

interface ApiMessage {
  id: string;
  channel_id: string;
  author: { id: string; username: string; global_name?: string | null; bot?: boolean };
  member?: { nick?: string | null };
  content: string;
  timestamp: string;
  mentions?: { id: string }[];
  message_reference?: { message_id?: string };
  attachments?: { url: string; filename: string; content_type?: string; size: number }[];
}

interface ApiChannel {
  id: string;
  name?: string;
  type: number;
  parent_id?: string | null;
  thread_metadata?: { archived?: boolean; locked?: boolean };
}

interface ApiRole {
  id: string;
  name: string;
  permissions: string;
  /** Set for a bot's or integration's own role, which can't be given to people. */
  managed?: boolean;
  position?: number;
}

/** Discord embed and button payloads for a card. */
export function renderEmbeds(views: CardView[] = []) {
  return views.map((v) => ({
    title: v.title.slice(0, 256),
    description: v.description.slice(0, 4_000),
    url: v.url,
    color: 0x5865f2,
    fields: v.fields.slice(0, 25).map((f) => ({ name: f.name.slice(0, 256), value: (f.value || '—').slice(0, 1_024) })),
    footer: v.footer ? { text: v.footer.slice(0, 2_048) } : undefined,
  }));
}

export function renderComponents(buttons: CardButton[] = []) {
  const rows = [];
  for (let i = 0; i < buttons.length && rows.length < 5; i += 5) {
    rows.push({
      type: 1,
      components: buttons.slice(i, i + 5).map((b) =>
        b.style === 'link' ? { type: 2, style: 5, label: b.label.slice(0, 80), url: b.url } : { type: 2, style: BUTTON_STYLE[b.style], label: b.label.slice(0, 80), custom_id: b.customId.slice(0, 100) },
      ),
    });
  }
  return rows;
}

function channelKind(c: ApiChannel): ChannelKind {
  if (c.type === 10 || c.type === 11 || c.type === 12) return 'thread';
  if (c.type === 15 || c.type === 16) return 'forum';
  return 'text';
}

function toChannelInfo(c: ApiChannel): ChannelInfo {
  return { id: c.id, name: c.name ?? '', kind: channelKind(c), parentId: c.parent_id ?? null, archived: Boolean(c.thread_metadata?.archived), locked: Boolean(c.thread_metadata?.locked) };
}

function mapError(err: unknown): never {
  if (err instanceof DiscordAPIError) {
    const code = Number(err.code);
    if (code === 10003) throw new PlatformError('unknown_channel', err.message);
    if (code === 10008) throw new PlatformError('unknown_message', err.message);
    if (code === 50001 || code === 50013) throw new PlatformError('missing_access', err.message);
    if (code === 50083 || code === 160005) throw new PlatformError('thread_locked', err.message);
    if (code === 160004) throw new PlatformError('thread_exists', err.message);
    if (err.status === 429) throw new PlatformError('rate_limited', err.message);
    throw new PlatformError('other', err.message);
  }
  throw err;
}

/**
 * Discord's REST API, one client for every server (bound per server by `bindGuild`). Every send passes a nonce with
 * `enforce_nonce`, so Discord returns the existing message instead of posting
 * twice when the outbox retries within its dedupe window.
 */
export class DiscordRestPlatform implements GuildPlatform {
  readonly rest: REST;
  readonly capabilities = DISCORD_CAPABILITIES;
  private roleCache = new Map<string, { at: number; roles: ApiRole[]; ownerId: string }>();

  constructor(token: string, public botUserId: string) {
    this.rest = new REST({ version: '10' }).setToken(token);
  }

  private async guildInfo(guildId: string): Promise<{ roles: ApiRole[]; ownerId: string }> {
    const hit = this.roleCache.get(guildId);
    if (hit && Date.now() - hit.at < limits.memberCacheMs) return hit;
    const guild = (await this.rest.get(Routes.guild(guildId))) as { owner_id: string; roles: ApiRole[] };
    const entry = { at: Date.now(), roles: guild.roles, ownerId: guild.owner_id };
    this.roleCache.set(guildId, entry);
    return entry;
  }

  async listRoles(guildId: string): Promise<{ id: string; name: string }[]> {
    const { roles } = await this.guildInfo(guildId);
    return roles
      .filter((r) => r.id !== guildId && !r.managed)
      .sort((a, b) => (b.position ?? 0) - (a.position ?? 0))
      .map((r) => ({ id: r.id, name: r.name }));
  }

  private toMessage(m: ApiMessage, thread: boolean): PlatformMessage {
    return {
      id: m.id,
      channelId: m.channel_id,
      threadId: thread ? m.channel_id : null,
      authorId: m.author.id,
      authorName: m.member?.nick || m.author.global_name || m.author.username,
      authorIsBot: Boolean(m.author.bot),
      content: m.content,
      postedAt: new Date(m.timestamp),
      mentionsBot: (m.mentions ?? []).some((u) => u.id === this.botUserId),
      referenceMessageId: m.message_reference?.message_id ?? null,
      attachments: (m.attachments ?? []).map((a) => ({ url: a.url, name: a.filename, contentType: a.content_type ?? null, size: a.size })),
    };
  }

  async getMessage(guildId: string, channelId: string, messageId: string): Promise<PlatformMessage | null> {
    try {
      const m = (await this.rest.get(Routes.channelMessage(channelId, messageId))) as ApiMessage;
      const ch = await this.getChannel(guildId, channelId);
      return this.toMessage(m, ch?.kind === 'thread');
    } catch {
      return null;
    }
  }

  async getMember(guildId: string, userId: string): Promise<MemberInfo | null> {
    try {
      const member = (await this.rest.get(Routes.guildMember(guildId, userId))) as { user: { id: string; username: string; global_name?: string }; nick?: string | null; roles: string[] };
      const { roles, ownerId } = await this.guildInfo(guildId);
      const everyone = roles.find((r) => r.id === guildId);
      let perms = BigInt(everyone?.permissions ?? '0');
      for (const r of roles) if (member.roles.includes(r.id)) perms |= BigInt(r.permissions);
      return { userId, displayName: member.nick || member.user.global_name || member.user.username, roleIds: member.roles, canManageGuild: userId === ownerId || hasManageServer(perms) };
    } catch (err) {
      if (err instanceof DiscordAPIError && (Number(err.code) === 10007 || Number(err.code) === 10013)) return null;
      throw err;
    }
  }

  async getChannel(_guildId: string, channelId: string): Promise<ChannelInfo | null> {
    try {
      return toChannelInfo((await this.rest.get(Routes.channel(channelId))) as ApiChannel);
    } catch (err) {
      if (err instanceof DiscordAPIError && (Number(err.code) === 10003 || err.status === 404)) return null;
      throw err;
    }
  }

  async listHistory(guildId: string, channelId: string, opts: { before?: string; limit: number }): Promise<PlatformMessage[]> {
    const query = new URLSearchParams({ limit: String(Math.min(100, opts.limit)) });
    if (opts.before) query.set('before', opts.before);
    const ch = await this.getChannel(guildId, channelId);
    if (!ch || ch.kind === 'forum') return [];
    const rows = (await this.rest.get(Routes.channelMessages(channelId), { query })) as ApiMessage[];
    return rows.map((m) => this.toMessage(m, ch.kind === 'thread'));
  }

  async listActiveThreads(guildId: string, channelId: string): Promise<ChannelInfo[]> {
    const res = (await this.rest.get(Routes.guildActiveThreads(guildId))) as { threads: ApiChannel[] };
    return res.threads.filter((t) => t.parent_id === channelId).map((t) => ({ ...toChannelInfo(t), kind: 'thread' as const, archived: false }));
  }

  async listGuildChannels(guildId: string): Promise<ChannelInfo[]> {
    const rows = (await this.rest.get(Routes.guildChannels(guildId))) as ApiChannel[];
    return rows.filter((c) => [0, 5, 15].includes(c.type)).map((c) => ({ ...toChannelInfo(c), archived: false, locked: false }));
  }

  async createPrivateChannel(guildId: string, name: string): Promise<string> {
    const { roles } = await this.guildInfo(guildId);
    const managers = roles.filter((r) => r.id !== guildId && hasManageServer(BigInt(r.permissions)));
    const allow = (PERM_VIEW_CHANNEL | PERM_SEND_MESSAGES | PERM_READ_HISTORY | PERM_EMBED_LINKS).toString();
    try {
      const ch = (await this.rest.post(Routes.guildChannels(guildId), {
        body: {
          name,
          type: 0,
          topic: 'Approvals from the community bot. Only people with Manage Server can see this channel.',
          permission_overwrites: [
            { id: guildId, type: 0, deny: PERM_VIEW_CHANNEL.toString() },
            { id: this.botUserId, type: 1, allow },
            ...managers.map((r) => ({ id: r.id, type: 0, allow })),
          ],
        },
      })) as ApiChannel;
      return ch.id;
    } catch (err) {
      return mapError(err);
    }
  }

  async startThread(_guildId: string, channelId: string, messageId: string, name: string): Promise<string> {
    try {
      const t = (await this.rest.post(Routes.threads(channelId, messageId), { body: { name: name.slice(0, 100), auto_archive_duration: 1_440 } })) as ApiChannel;
      return t.id;
    } catch (err) {
      // 160004: a thread already exists for this message; its id is the message id.
      if (err instanceof DiscordAPIError && Number(err.code) === 160004) return messageId;
      return mapError(err);
    }
  }

  async send(_guildId: string, req: SendRequest): Promise<SendResult> {
    try {
      const m = (await this.rest.post(Routes.channelMessages(req.channelId), {
        body: {
          content: req.content || undefined,
          nonce: req.nonce,
          enforce_nonce: true,
          allowed_mentions: { parse: [], users: req.allowedUserIds.slice(0, 100), replied_user: false },
          message_reference: req.replyToMessageId ? { message_id: req.replyToMessageId, fail_if_not_exists: false } : undefined,
          embeds: req.embeds?.length ? renderEmbeds(req.embeds) : undefined,
          components: req.buttons?.length ? renderComponents(req.buttons) : undefined,
        },
      })) as ApiMessage;
      return { messageId: m.id, channelId: m.channel_id };
    } catch (err) {
      return mapError(err);
    }
  }

  async setBotProfile(guildId: string, profile: { nick?: string | null; avatar?: string | null }): Promise<{ avatarUrl: string | null }> {
    try {
      // discord.js waits out rate limits; a dashboard request shouldn't, so give up after 15 s.
      const me = (await this.rest.patch(Routes.guildMember(guildId, '@me'), { body: profile, signal: AbortSignal.timeout(15_000) })) as { avatar?: string | null };
      return { avatarUrl: me.avatar ? `https://cdn.discordapp.com/guilds/${guildId}/users/${this.botUserId}/avatars/${me.avatar}.png?size=128` : null };
    } catch (err) {
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new PlatformError('rate_limited', 'Discord is limiting profile changes right now. Try again in a few minutes.');
      }
      return mapError(err);
    }
  }

  /** Fetched messages don't carry nonces, so recovery relies on `enforce_nonce` returning the earlier message. */
  async findRecentByNonce(): Promise<SendResult | null> {
    return null;
  }

  async editMessage(_guildId: string, channelId: string, messageId: string, req: { content?: string; embeds?: CardView[]; buttons?: CardButton[] }): Promise<void> {
    try {
      await this.rest.patch(Routes.channelMessage(channelId, messageId), {
        body: {
          ...(req.content !== undefined ? { content: req.content } : {}),
          ...(req.embeds ? { embeds: renderEmbeds(req.embeds) } : {}),
          ...(req.buttons ? { components: renderComponents(req.buttons) } : {}),
          allowed_mentions: { parse: [] },
        },
      });
    } catch (err) {
      mapError(err);
    }
  }

  async react(_guildId: string, channelId: string, messageId: string, emoji: string): Promise<void> {
    try {
      await this.rest.put(Routes.channelMessageOwnReaction(channelId, messageId, encodeURIComponent(emoji)));
    } catch (err) {
      mapError(err);
    }
  }

  messageUrl(guildId: string, channelId: string, messageId: string): string {
    return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
  }
}
