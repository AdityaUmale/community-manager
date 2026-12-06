import { decryptCredential } from '../../config/credentials';
import { logger } from '../../config/logger';
import {
  PlatformError,
  type CardButton,
  type CardView,
  type ChannelInfo,
  type CommunityPlatform,
  type CommunityRef,
  type MemberInfo,
  type PlatformCapabilities,
  type PlatformMessage,
  type SendRequest,
  type SendResult,
} from '../../ports';
import type { Binding } from '../platforms';
import { SLACK_HOSTS, SlackApi, type SlackBlock, type SlackChannel, type SlackHosts, type SlackUser } from './api';
import { channelKey, messageKey, parseChannelKey, parseMessageKey, slackMessageUrl } from './ids';
import { displayName } from './normalize';
import { cardFallback, mentionedIds, renderButtons, renderCard, renderMessage, SECTION_MAX } from './render';

/** Slack reacts by emoji name. */
const SLACK_EMOJI_NAMES: Record<string, string> = { '👀': 'eyes' };

export const SLACK_CAPABILITIES: PlatformCapabilities = {
  threads: true,
  // Apps outside the Marketplace may read history once a minute, 15 messages at a time.
  history: 'throttled',
  forms: 'modal',
  approvals: 'private_channel',
  // One app name and icon everywhere; per-message names (chat:write.customize) aren't used yet.
  botProfile: 'none',
  // Finding a message by its metadata means reading history, which is throttled.
  sendRecovery: 'none',
  maxChars: SECTION_MAX,
  channelRefs: false,
  label: 'Slack',
  replies: 'thread',
};

/** What the adapter keeps in `Community.meta` for a Slack workspace. */
export interface SlackMeta {
  /** `acme` in acme.slack.com, for message links. */
  teamDomain?: string;
  botUserId?: string;
  appId?: string;
  /** Who installed the bot: a manager even without admin rights, and invited to the approvals channel. */
  installerId?: string;
  /** Owners and admins as of the last refresh, so the dashboard can list a person's Slack workspaces. */
  adminIds?: string[];
  adminsAt?: string;
}

export function slackMeta(meta: unknown): SlackMeta {
  return meta && typeof meta === 'object' ? (meta as SlackMeta) : {};
}

/** Owners and admins manage the workspace and count as team; so does whoever installed the bot. */
export function memberFromSlack(u: SlackUser, installerId?: string): MemberInfo | null {
  if (u.deleted) return null;
  const manager = Boolean(u.is_owner || u.is_admin || u.is_primary_owner) || u.id === installerId;
  return { userId: u.id, displayName: displayName(u), roleIds: [], canManageGuild: manager, isTeam: manager };
}

function channelInfo(c: SlackChannel): ChannelInfo {
  return { id: c.id, name: c.name ?? c.id, kind: c.is_private ? 'private' : 'text', parentId: null, archived: Boolean(c.is_archived), locked: false };
}

/** The bot in one Slack workspace, with that workspace's own token. */
export class SlackCommunity implements CommunityPlatform {
  readonly capabilities = SLACK_CAPABILITIES;
  readonly botUserId: string;
  private readonly meta: SlackMeta;

  constructor(readonly api: SlackApi, private community: CommunityRef) {
    this.meta = slackMeta(community.meta);
    this.botUserId = this.meta.botUserId ?? '';
  }

  /** Reading one message means reading history, which Slack throttles. */
  async getMessage(): Promise<PlatformMessage | null> {
    return null;
  }

  async getMember(userId: string): Promise<MemberInfo | null> {
    if (!/^[UW][A-Z0-9]+$/.test(userId)) return null;
    const u = await this.api.userInfo(userId);
    return u && !u.is_bot ? memberFromSlack(u, this.meta.installerId) : null;
  }

  async getChannel(channelId: string): Promise<ChannelInfo | null> {
    const where = parseChannelKey(channelId);
    if (!where) return null;
    if (where.threadTs) return { id: channelId, name: 'thread', kind: 'thread', parentId: where.channel, archived: false, locked: false };
    const c = await this.api.channelInfo(where.channel);
    return c && !c.is_im && !c.is_mpim ? channelInfo(c) : null;
  }

  async listHistory(): Promise<PlatformMessage[]> {
    return [];
  }

  async listActiveThreads(): Promise<ChannelInfo[]> {
    return [];
  }

  /** Public channels, and private ones the bot was invited to. */
  async listChannels(): Promise<ChannelInfo[]> {
    return (await this.api.channels()).filter((c) => !c.is_im && !c.is_mpim).map(channelInfo);
  }

  /** Joins the public channels the bot isn't in yet. Private ones are only listed once someone invites the bot. */
  async prepareChannels(channelIds: string[]): Promise<void> {
    // Each channel on its own: one that fails (archived, rate limited) mustn't stop the others.
    for (const id of channelIds.filter((c) => /^[CG][A-Z0-9]+$/.test(c))) {
      try {
        const c = await this.api.channelInfo(id);
        if (c && !c.is_member && !c.is_private) await this.api.join(id);
      } catch (err) {
        logger.warn({ channel: id, err: String(err) }, 'slack channel join failed');
      }
    }
  }

  async listAdmins(): Promise<MemberInfo[]> {
    return (await this.listMembers()).filter((m) => m.canManageGuild);
  }

  /** Every person in the workspace: no bots, Slackbot or deactivated accounts. */
  async listMembers(): Promise<MemberInfo[]> {
    const people = (await this.api.users()).filter((u) => !u.is_bot && u.id !== 'USLACKBOT');
    return people.map((u) => memberFromSlack(u, this.meta.installerId)).filter((m): m is MemberInfo => Boolean(m));
  }

  /**
   * The private approvals channel, with the installer invited. A name someone already took gets
   * a number, since the bot can't see a private channel it isn't in.
   */
  async createPrivateChannel(name: string): Promise<string> {
    let channel: SlackChannel | null = null;
    for (let n = 1; !channel && n <= 5; n++) {
      try {
        channel = await this.api.createChannel(n === 1 ? name : `${name}-${n}`, true);
      } catch (err) {
        if (!(err instanceof PlatformError && /name_taken/.test(err.message))) throw err;
      }
    }
    if (!channel) throw new PlatformError('other', `Slack: every name from ${name} to ${name}-5 is taken`);
    if (this.meta.installerId) await this.api.invite(channel.id, [this.meta.installerId]).catch(() => undefined);
    return channel.id;
  }

  /** A thread is the message it hangs off; Slack makes it on the first reply. */
  async startThread(channelId: string, messageId: string): Promise<string> {
    const msg = parseMessageKey(messageId);
    const where = parseChannelKey(channelId);
    if (!msg || !where) throw new PlatformError('unknown_message', `Not a Slack message: ${messageId}`);
    return channelKey(where.channel, where.threadTs ?? msg.ts);
  }

  /** Names for the people a message mentions, looked up in the workspace. */
  private async names(texts: string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    for (const id of mentionedIds(texts.join('\n'))) {
      const u = /^[UW][A-Z0-9]+$/.test(id) ? await this.api.userInfo(id).catch(() => null) : null;
      if (u) names.set(id, displayName(u));
    }
    return names;
  }

  private async render(req: { content?: string; embeds?: CardView[]; buttons?: CardButton[] }, allowedUserIds: string[]): Promise<{ text: string; blocks: SlackBlock[] }> {
    const texts = [req.content ?? '', ...(req.embeds ?? []).flatMap((e) => [e.description, ...e.fields.map((f) => f.value)])];
    const opts = { allowedUserIds, names: await this.names(texts) };
    const message = req.content ? renderMessage(req.content, opts) : { text: '', blocks: [] };
    const cards = (req.embeds ?? []).flatMap((e) => renderCard(e, opts));
    const blocks = [...message.blocks, ...cards, ...renderButtons(req.buttons)].slice(0, 50);
    const card = req.embeds?.[0];
    return { text: message.text || (card ? cardFallback(card) : ' '), blocks };
  }

  async send(req: SendRequest): Promise<SendResult> {
    const where = parseChannelKey(req.channelId);
    if (!where) throw new PlatformError('unknown_channel', `Not a Slack channel: ${req.channelId}`);
    // Slack has no reply to a message; a reply outside a thread goes in the message's thread.
    const reply = req.replyToMessageId ? parseMessageKey(req.replyToMessageId) : null;
    const threadTs = where.threadTs ?? (reply && reply.channel === where.channel ? reply.ts : null);
    const sent = await this.api.postMessage({ channel: where.channel, ...(await this.render(req, req.allowedUserIds)), ...(threadTs ? { thread_ts: threadTs } : {}) });
    return { messageId: messageKey(where.channel, sent.ts), channelId: channelKey(where.channel, threadTs) };
  }

  /** Needs the `reactions:write` scope; an install from before it was added refuses, and the outbox posts the text instead. */
  async react(_channelId: string, messageId: string, emoji: string): Promise<void> {
    const msg = parseMessageKey(messageId);
    if (!msg) throw new PlatformError('unknown_message', `Not a Slack message: ${messageId}`);
    try {
      await this.api.call('reactions.add', { channel: msg.channel, timestamp: msg.ts, name: SLACK_EMOJI_NAMES[emoji] ?? emoji });
    } catch (err) {
      if (err instanceof PlatformError && /already_reacted/.test(err.message)) return;
      throw err;
    }
  }

  /** Slack has no nonce; the outbox marks an unconfirmed send as unknown instead of sending again. */
  async findRecentByNonce(): Promise<SendResult | null> {
    return null;
  }

  async editMessage(_channelId: string, messageId: string, req: { content?: string; embeds?: CardView[]; buttons?: CardButton[] }): Promise<void> {
    const msg = parseMessageKey(messageId);
    if (!msg) throw new PlatformError('unknown_message', `Not a Slack message: ${messageId}`);
    await this.api.update({ channel: msg.channel, ts: msg.ts, ...(await this.render(req, [])) });
  }

  messageUrl(channelId: string, messageId: string): string {
    return slackMessageUrl(this.meta.teamDomain, channelId, messageId);
  }

  async setBotProfile(): Promise<{ avatarUrl: string | null }> {
    throw new PlatformError('other', 'The bot has one name and logo in every Slack workspace.');
  }

  async downloadFile(ref: string, maxBytes: number): Promise<Uint8Array | null> {
    const url = ref.match(/^slack-file:(.+)$/)?.[1];
    return url ? this.api.download(url, maxBytes).catch(() => null) : null;
  }
}

/** Slack bots are per workspace: each community carries its own encrypted token. */
export const slackBinding =
  (fetchFn: (url: string, init?: RequestInit) => Promise<Response> = fetch, hosts: SlackHosts = SLACK_HOSTS): Binding =>
  (community) => {
    if (!community.credentials) throw new PlatformError('missing_access', 'This Slack workspace has no stored token; add the bot again.');
    return new SlackCommunity(new SlackApi(decryptCredential(community.credentials), fetchFn, hosts), community);
  };
