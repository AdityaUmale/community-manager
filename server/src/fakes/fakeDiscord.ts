import { DISCORD_CAPABILITIES } from '../adapters/platforms';
import { limits } from '../config/limits';
import {
  PlatformError,
  type CardButton,
  type CardView,
  type ChannelInfo,
  type ChannelKind,
  type GuildPlatform,
  type MemberInfo,
  type PlatformAttachment,
  type PlatformMessage,
  type SendRequest,
  type SendResult,
} from '../ports';

interface FakeChannel extends ChannelInfo {
  guildId: string;
  deleted: boolean;
  /** Only these user ids (plus managers and the bot) can see a private channel. */
  private: boolean;
}

/** A file a member attaches. The fake model reads an "image" as the text of its bytes. */
export interface FakeFile {
  name: string;
  contentType: string | null;
  body: string | Uint8Array<ArrayBuffer>;
}

export interface FakeMessage extends PlatformMessage {
  guildId: string;
  deleted: boolean;
  nonce?: string;
  allowedUserIds?: string[];
  embeds?: CardView[];
  buttons?: CardButton[];
}

export interface SentRecord {
  id: string;
  guildId: string;
  channelId: string;
  content: string;
  /** Users actually pinged: mentioned in content AND allowed. */
  pinged: string[];
  replyTo: string | null;
  embeds: CardView[];
  buttons: CardButton[];
  isApprovalChannel: boolean;
  nonce: string;
}

/**
 * In-memory Discord that applies the rules the product depends on:
 * the 2,000-character limit, allowedMentions (never roles or @everyone),
 * nonce dedupe, reply references that don't fail when the target was deleted,
 * locked and archived threads, deleted channels, and members leaving.
 */
export class FakeDiscord implements GuildPlatform {
  readonly capabilities = DISCORD_CAPABILITIES;
  channels = new Map<string, FakeChannel>();
  messages = new Map<string, FakeMessage>();
  members = new Map<string, MemberInfo & { guildId: string }>();
  sent: SentRecord[] = [];
  /** The bot's reactions on members' messages. */
  reactions: { channelId: string; messageId: string; emoji: string }[] = [];
  /** False plays a server where the bot lacks Add Reactions. */
  reactionsAllowed = true;
  private seq = 1_000_000;
  private nonceIndex = new Map<string, SendResult>();
  private failures: { count: number; error: PlatformError | Error }[] = [];
  approvalChannels = new Set<string>();
  /** The bot's per-server name and avatar, as Discord would store them. */
  botProfiles = new Map<string, { nick: string | null; avatar: string | null }>();

  constructor(public botUserId = 'bot-1', private now: () => Date = () => new Date()) {}

  nextId(): string {
    return String(++this.seq);
  }

  private putChannel(c: Pick<FakeChannel, 'id' | 'guildId' | 'name' | 'kind' | 'parentId'>, isPrivate = false): void {
    this.channels.set(c.id, { ...c, archived: false, locked: false, deleted: false, private: isPrivate });
  }

  // ─── Scenario helpers ────────────────────────────────────────

  addGuild(guildId: string): void {
    this.addMember(guildId, this.botUserId, 'cm-bot', { manage: true });
  }

  addChannel(guildId: string, name: string, kind: ChannelKind = 'text', parentId: string | null = null): string {
    const id = this.nextId();
    this.putChannel({ id, guildId, name, kind, parentId });
    return id;
  }

  addMember(guildId: string, userId: string, displayName: string, opts: { manage?: boolean; roles?: string[] } = {}): void {
    this.members.set(`${guildId}:${userId}`, { guildId, userId, displayName, roleIds: opts.roles ?? [], canManageGuild: Boolean(opts.manage) });
  }

  removeMember(guildId: string, userId: string): void {
    this.members.delete(`${guildId}:${userId}`);
  }

  /** Attachment bodies by CDN URL, served by the simulator's fetch. */
  files = new Map<string, FakeFile>();

  private upload(channelId: string, messageId: string, f: FakeFile): PlatformAttachment {
    const url = `https://cdn.discordapp.com/attachments/${channelId}/${messageId}/${encodeURIComponent(f.name)}?ex=fake`;
    this.files.set(url, f);
    return { url, name: f.name, contentType: f.contentType, size: Buffer.byteLength(f.body) };
  }

  /** A community member posts. Returns the PlatformMessage the gateway would deliver. */
  post(guildId: string, channelId: string, authorId: string, content: string, opts: { mentionsBot?: boolean; replyTo?: string; at?: Date; files?: FakeFile[] } = {}): FakeMessage {
    const ch = this.channels.get(channelId);
    if (!ch || ch.deleted) throw new Error(`no channel ${channelId}`);
    const member = this.members.get(`${guildId}:${authorId}`);
    const id = this.nextId();
    const inThread = ch.kind === 'thread' || ch.kind === 'forum_post';
    const msg: FakeMessage = {
      id,
      guildId,
      channelId,
      threadId: inThread ? channelId : null,
      authorId,
      authorName: member?.displayName ?? authorId,
      authorIsBot: authorId === this.botUserId,
      content,
      postedAt: opts.at ?? this.now(),
      mentionsBot: Boolean(opts.mentionsBot) || content.includes(`<@${this.botUserId}>`),
      referenceMessageId: opts.replyTo ?? null,
      attachments: (opts.files ?? []).map((f) => this.upload(channelId, id, f)),
      deleted: false,
    };
    this.messages.set(id, msg);
    return msg;
  }

  /** Forum post: a thread whose first message has the thread's id. */
  postForum(guildId: string, forumId: string, authorId: string, title: string, content: string): FakeMessage {
    const id = this.nextId();
    this.putChannel({ id, guildId, name: title, kind: 'forum_post', parentId: forumId });
    const member = this.members.get(`${guildId}:${authorId}`);
    const msg: FakeMessage = { id, guildId, channelId: id, threadId: id, authorId, authorName: member?.displayName ?? authorId, authorIsBot: false, content, postedAt: this.now(), mentionsBot: false, referenceMessageId: null, attachments: [], deleted: false };
    this.messages.set(id, msg);
    return msg;
  }

  deleteMessage(id: string): void {
    const m = this.messages.get(id);
    if (m) m.deleted = true;
  }

  deleteChannel(id: string): void {
    const c = this.channels.get(id);
    if (c) c.deleted = true;
  }

  lockThread(id: string): void {
    const c = this.channels.get(id);
    if (c) c.locked = true;
  }

  archiveThread(id: string): void {
    const c = this.channels.get(id);
    if (c) c.archived = true;
  }

  failNextSends(count: number, error: PlatformError | Error = new PlatformError('other', 'injected failure')): void {
    this.failures.push({ count, error });
  }

  publicMessages(guildId?: string): SentRecord[] {
    return this.sent.filter((s) => !s.isApprovalChannel && (!guildId || s.guildId === guildId));
  }

  cardMessages(guildId?: string): SentRecord[] {
    return this.sent.filter((s) => s.isApprovalChannel && (!guildId || s.guildId === guildId));
  }

  // ─── CommunityPlatform ───────────────────────────────────────

  async getMessage(_guildId: string, _channelId: string, messageId: string): Promise<PlatformMessage | null> {
    const m = this.messages.get(messageId);
    return m && !m.deleted ? m : null;
  }

  async getMember(guildId: string, userId: string): Promise<MemberInfo | null> {
    return this.members.get(`${guildId}:${userId}`) ?? null;
  }

  async getChannel(guildId: string, channelId: string): Promise<ChannelInfo | null> {
    const c = this.channels.get(channelId);
    if (!c || c.deleted || c.guildId !== guildId) return null;
    return { id: c.id, name: c.name, kind: c.kind, parentId: c.parentId, archived: c.archived, locked: c.locked };
  }

  async listHistory(guildId: string, channelId: string, opts: { before?: string; limit: number }): Promise<PlatformMessage[]> {
    const all = [...this.messages.values()]
      .filter((m) => m.guildId === guildId && m.channelId === channelId && !m.deleted)
      .sort((a, b) => Number(b.id) - Number(a.id));
    const start = opts.before ? all.findIndex((m) => Number(m.id) < Number(opts.before)) : 0;
    return start < 0 ? [] : all.slice(start, start + opts.limit);
  }

  async listActiveThreads(guildId: string, channelId: string): Promise<ChannelInfo[]> {
    return [...this.channels.values()].filter((c) => c.guildId === guildId && c.parentId === channelId && !c.deleted && !c.archived);
  }

  async listGuildChannels(guildId: string): Promise<ChannelInfo[]> {
    return [...this.channels.values()].filter((c) => c.guildId === guildId && !c.deleted && (c.kind === 'text' || c.kind === 'forum'));
  }

  async createPrivateChannel(guildId: string, name: string): Promise<string> {
    const id = this.nextId();
    this.putChannel({ id, guildId, name, kind: 'private', parentId: null }, true);
    this.approvalChannels.add(id);
    return id;
  }

  async startThread(guildId: string, channelId: string, messageId: string, name: string): Promise<string> {
    const existing = this.channels.get(messageId);
    if (existing && !existing.deleted) return messageId;
    const m = this.messages.get(messageId);
    if (!m || m.deleted) throw new PlatformError('unknown_message', 'Unknown Message');
    const parent = this.channels.get(channelId);
    if (!parent || parent.deleted) throw new PlatformError('unknown_channel', 'Unknown Channel');
    // Discord: a thread started from a message has the same id as the message.
    this.putChannel({ id: messageId, guildId, name: name.slice(0, 100), kind: 'thread', parentId: channelId });
    return messageId;
  }

  async send(guildId: string, req: SendRequest): Promise<SendResult> {
    const ch = this.channels.get(req.channelId);
    if (!ch || ch.deleted || ch.guildId !== guildId) throw new PlatformError('unknown_channel', 'Unknown Channel');
    if (ch.locked) throw new PlatformError('thread_locked', 'Thread is locked');
    const nonceKey = `${req.channelId}:${req.nonce}`;
    const prior = this.nonceIndex.get(nonceKey);
    if (prior) return prior; // enforce_nonce: same nonce returns the existing message
    const failure = this.failures[0];
    if (failure) {
      failure.count--;
      if (failure.count <= 0) this.failures.shift();
      throw failure.error;
    }
    if (req.content.length > limits.discordMaxChars) throw new PlatformError('other', 'Content exceeds 2000 characters');
    ch.archived = false; // posting unarchives
    const id = this.nextId();
    const mentioned = [...req.content.matchAll(/<@!?(\d+|[\w-]+)>/g)].map((m) => m[1]);
    const pinged = [...new Set(mentioned.filter((u) => req.allowedUserIds.includes(u)))];
    const replyTarget = req.replyToMessageId ? this.messages.get(req.replyToMessageId) : undefined;
    const msg: FakeMessage = {
      id,
      guildId,
      channelId: req.channelId,
      threadId: ch.kind === 'thread' || ch.kind === 'forum_post' ? req.channelId : null,
      authorId: this.botUserId,
      authorName: 'cm-bot',
      authorIsBot: true,
      content: req.content,
      postedAt: this.now(),
      mentionsBot: false,
      referenceMessageId: replyTarget && !replyTarget.deleted ? replyTarget.id : null, // fail_if_not_exists: false
      attachments: [],
      deleted: false,
      nonce: req.nonce,
      allowedUserIds: req.allowedUserIds,
      embeds: req.embeds,
      buttons: req.buttons,
    };
    this.messages.set(id, msg);
    const result = { messageId: id, channelId: req.channelId };
    this.nonceIndex.set(nonceKey, result);
    this.sent.push({ id, guildId, channelId: req.channelId, content: req.content, pinged, replyTo: msg.referenceMessageId, embeds: req.embeds ?? [], buttons: req.buttons ?? [], isApprovalChannel: this.approvalChannels.has(req.channelId), nonce: req.nonce });
    return result;
  }

  async findRecentByNonce(_guildId: string, channelId: string, nonce: string): Promise<SendResult | null> {
    return this.nonceIndex.get(`${channelId}:${nonce}`) ?? null;
  }

  async editMessage(_guildId: string, _channelId: string, messageId: string, req: { content?: string; embeds?: CardView[]; buttons?: CardButton[] }): Promise<void> {
    const m = this.messages.get(messageId);
    if (!m) throw new PlatformError('unknown_message', 'Unknown Message');
    if (req.content !== undefined) m.content = req.content;
    if (req.embeds) m.embeds = req.embeds;
    if (req.buttons) m.buttons = req.buttons;
    const rec = this.sent.find((s) => s.id === messageId);
    if (rec) {
      if (req.embeds) rec.embeds = req.embeds;
      if (req.buttons) rec.buttons = req.buttons;
    }
  }

  async react(_guildId: string, channelId: string, messageId: string, emoji: string): Promise<void> {
    if (!this.reactionsAllowed) throw new PlatformError('missing_access', 'Missing Permissions');
    const m = this.messages.get(messageId);
    if (!m || m.deleted || (m.threadId ?? m.channelId) !== channelId) throw new PlatformError('unknown_message', 'Unknown Message');
    if (!this.reactions.some((r) => r.messageId === messageId && r.emoji === emoji)) this.reactions.push({ channelId, messageId, emoji });
  }

  messageUrl(guildId: string, channelId: string, messageId: string): string {
    return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
  }

  roles = new Map<string, { id: string; name: string }[]>();

  addRole(guildId: string, id: string, name: string): void {
    this.roles.set(guildId, [...(this.roles.get(guildId) ?? []), { id, name }]);
  }

  async listRoles(guildId: string): Promise<{ id: string; name: string }[]> {
    return this.roles.get(guildId) ?? [];
  }

  async setBotProfile(guildId: string, profile: { nick?: string | null; avatar?: string | null }): Promise<{ avatarUrl: string | null }> {
    const current = this.botProfiles.get(guildId) ?? { nick: null, avatar: null };
    const next = { nick: profile.nick === undefined ? current.nick : profile.nick, avatar: profile.avatar === undefined ? current.avatar : profile.avatar };
    this.botProfiles.set(guildId, next);
    return { avatarUrl: next.avatar ? `https://cdn.example/guilds/${guildId}/avatar.png` : null };
  }
}
