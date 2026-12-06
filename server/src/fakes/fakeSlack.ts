import type { SlackBlock, SlackFile, SlackHosts, SlackUser } from '../adapters/slack/api';
import { SLACK_BOT_SCOPES } from '../adapters/slack/install';
import { SLACK_SPEC, slackCallErrors } from './slackSpec';

/**
 * An in-memory Slack Web API, served through `fetch`, so the simulator runs the real client,
 * renderer and event handlers. It applies the rules the product depends on:
 *
 * - one bot token per workspace, revocable; OAuth codes are single-use;
 * - every call as Slack documents it (slackSpec.ts): known arguments, required ones, an accepted
 *   content type, and a granted scope;
 * - the bot only posts in channels it's in, sees private channels only when invited, and joins
 *   public ones only;
 * - Block Kit limits: 50 blocks, 3,000 characters a section, 150 a header, 25 buttons, no empty
 *   text, and the modal limits;
 * - mrkdwn: every `<…>` must be a mention, channel, broadcast or link, and every `&` an entity;
 *   pings are `<@U…>`; `<!channel>`, `<!here>`, `<!everyone>` and `<!subteam^…>` are broadcasts;
 * - a modal's trigger works once, within 3 seconds; ephemeral answers go to `response_url`.
 */

export const FAKE_SLACK_HOSTS: SlackHosts = { api: 'https://slack.test/api', trusted: /^https:\/\/([a-z0-9-]+\.)*slack\.test\// };

export interface SlackSent {
  teamId: string;
  channel: string;
  ts: string;
  threadTs: string | null;
  /** The fallback text as sent. */
  text: string;
  blocks: SlackBlock[];
  /** Users who got a notification from a mention. */
  pinged: string[];
  /** A broadcast or group mention got through. */
  broadcast: boolean;
  /** Button labels and their action ids. */
  buttons: { label: string; actionId: string; url?: string }[];
  edits: number;
}

export interface SlackResponse {
  url: string;
  text: string;
}

interface FakeChannel {
  id: string;
  name: string;
  isPrivate: boolean;
  members: Set<string>;
  /** Message timestamps posted here. */
  messages: Map<string, { user: string; text: string; threadTs: string | null }>;
}

interface FakeTeam {
  id: string;
  name: string;
  domain: string;
  botUserId: string;
  token: string | null;
  /** The bot scopes the install granted. */
  scopes: string[];
  users: Map<string, SlackUser>;
  channels: Map<string, FakeChannel>;
}

const BROADCAST = /<!(channel|here|everyone)(\|[^>]*)?>|<!subteam\^/;

/** Slack mrkdwn as the product must write it; throws like a strict reviewer would. */
export function checkMrkdwn(text: string): void {
  for (const m of text.matchAll(/<([^>]*)>/g)) {
    const inner = m[1];
    if (/^@[UW][A-Z0-9]+$/.test(inner) || /^#[CG][A-Z0-9]+(\|[^>]*)?$/.test(inner) || /^!/.test(inner) || /^(https?:\/\/|mailto:)[^\s|]+(\|[^<>]*)?$/.test(inner)) continue;
    throw new Error(`invalid_blocks: stray markup <${inner}>`);
  }
  if (/<(?![@#!]|https?:|mailto:)/.test(text.replace(/<[^>]*>/g, ''))) throw new Error('invalid_blocks: stray <');
  if (/&(?!(amp|lt|gt);)/.test(text)) throw new Error('invalid_blocks: unescaped &');
}

export class FakeSlack {
  readonly hosts = FAKE_SLACK_HOSTS;
  readonly clientId = 'fake-client-id';
  readonly clientSecret = 'fake-client-secret';
  readonly signingSecret = 'fake-signing-secret';
  teams = new Map<string, FakeTeam>();
  sent: SlackSent[] = [];
  /** The bot's reactions on members' messages. */
  reactions: { teamId: string; channel: string; ts: string; name: string }[] = [];
  /** False plays an install from before the bot asked for `reactions:write`. */
  reactionsScope = true;
  ephemeral: { channel: string; user: string; text: string }[] = [];
  responses: SlackResponse[] = [];
  views: { triggerId: string; view: Record<string, unknown> }[] = [];
  files = new Map<string, string>();
  calls: string[] = [];
  /** `response_url` replies time out, as when Slack's hooks are unreachable. */
  hooksDown = false;
  private codes = new Map<string, { teamId: string; userId: string }>();
  private triggers = new Map<string, { at: number; used: boolean }>();
  private failures: { count: number; method?: string; error?: string; retryAfter?: number; network?: boolean }[] = [];
  private seq = 0;
  private lastTs = 0;

  constructor(private now: () => Date) {}

  // ─── World ───────────────────────────────────────────────────

  addTeam(name: string, domain = name.toLowerCase().replace(/[^a-z0-9]/g, '')): string {
    const id = `T${String(++this.seq).padStart(8, '0')}`;
    const botUserId = `UBOT${this.seq}`;
    this.teams.set(id, { id, name, domain, botUserId, token: null, scopes: [], users: new Map([[botUserId, { id: botUserId, name: 'cm', is_bot: true }]]), channels: new Map() });
    return id;
  }

  addUser(teamId: string, name: string, opts: { admin?: boolean; owner?: boolean; id?: string } = {}): string {
    const id = opts.id ?? `U${String(++this.seq).padStart(8, '0')}`;
    this.team(teamId).users.set(id, { id, team_id: teamId, name: name.toLowerCase(), real_name: name, profile: { display_name: name, real_name: name }, is_admin: Boolean(opts.admin || opts.owner), is_owner: Boolean(opts.owner) });
    return id;
  }

  addChannel(teamId: string, name: string, opts: { private?: boolean; members?: string[]; botIn?: boolean } = {}): string {
    const team = this.team(teamId);
    const id = `${opts.private ? 'G' : 'C'}${String(++this.seq).padStart(8, '0')}`;
    team.channels.set(id, { id, name, isPrivate: Boolean(opts.private), members: new Set([...(opts.members ?? []), ...(opts.botIn ? [team.botUserId] : [])]), messages: new Map() });
    return id;
  }

  /** The person approved the install on Slack's page; Slack sends them back with this code. */
  authorize(teamId: string, userId: string): string {
    const code = `oauth-${++this.seq}`;
    this.codes.set(code, { teamId, userId });
    return code;
  }

  revoke(teamId: string): void {
    this.team(teamId).token = null;
  }

  /** The next `count` calls (to `method` only, when given) fail. */
  failNext(count: number, failure: { method?: string; error?: string; retryAfter?: number; network?: boolean } = {}): void {
    this.failures.push({ count, ...failure });
  }

  team(id: string): FakeTeam {
    const t = this.teams.get(id);
    if (!t) throw new Error(`no team ${id}`);
    return t;
  }

  channel(teamId: string, id: string): FakeChannel {
    const c = this.team(teamId).channels.get(id);
    if (!c) throw new Error(`no channel ${id}`);
    return c;
  }

  botIn(teamId: string, channel: string): boolean {
    const t = this.team(teamId);
    return this.channel(teamId, channel).members.has(t.botUserId);
  }

  inChannel(channel: string): SlackSent[] {
    return this.sent.filter((s) => s.channel === channel);
  }

  last(channel: string): SlackSent {
    const all = this.inChannel(channel);
    if (!all.length) throw new Error(`nothing sent in ${channel}`);
    return all[all.length - 1];
  }

  private nextTs(): string {
    const ms = Math.max(this.now().getTime(), this.lastTs + 1);
    this.lastTs = ms;
    return `${Math.floor(ms / 1_000)}.${String((ms % 1_000) * 1_000).padStart(6, '0')}`;
  }

  // ─── Events the app receives ─────────────────────────────────

  private envelope(teamId: string, event: Record<string, unknown>) {
    return { type: 'event_callback', team_id: teamId, event_id: `Ev${++this.seq}`, event_time: Math.floor(this.now().getTime() / 1_000), event };
  }

  /** A person posts; returns the Events API envelope and the event. */
  message(teamId: string, channel: string, user: string, text: string, opts: { threadTs?: string; files?: { name: string; mimetype: string; body: string }[] } = {}) {
    const ts = this.nextTs();
    const c = this.channel(teamId, channel);
    c.messages.set(ts, { user, text, threadTs: opts.threadTs ?? null });
    const files: SlackFile[] = (opts.files ?? []).map((f, i) => {
      const url = `https://files.slack.test/files-pri/${teamId}-F${this.seq}${i}/${f.name}`;
      this.files.set(url, f.body);
      return { id: `F${++this.seq}`, name: f.name, mimetype: f.mimetype, size: f.body.length, url_private: url };
    });
    const event = { type: 'message', channel, channel_type: c.isPrivate ? 'group' : 'channel', user, text, ts, ...(opts.threadTs ? { thread_ts: opts.threadTs } : {}), ...(files.length ? { subtype: 'file_share', files } : {}) };
    return { body: this.envelope(teamId, event), ts };
  }

  /** The echo Slack sends of the bot's own post. */
  echo(teamId: string, sent: SlackSent) {
    return this.envelope(teamId, { type: 'message', channel: sent.channel, bot_id: 'BBOT', user: this.team(teamId).botUserId, text: sent.text, ts: sent.ts });
  }

  edit(teamId: string, channel: string, ts: string, text: string) {
    return this.envelope(teamId, { type: 'message', subtype: 'message_changed', channel, ts: this.nextTs(), message: { ts, text, user: this.channel(teamId, channel).messages.get(ts)?.user } });
  }

  remove(teamId: string, channel: string, ts: string) {
    return this.envelope(teamId, { type: 'message', subtype: 'message_deleted', channel, ts: this.nextTs(), deleted_ts: ts });
  }

  reaction(teamId: string, user: string, sent: SlackSent, name: string, added = true) {
    return this.envelope(teamId, { type: added ? 'reaction_added' : 'reaction_removed', user, reaction: name, item: { type: 'message', channel: sent.channel, ts: sent.ts } });
  }

  uninstalled(teamId: string) {
    return this.envelope(teamId, { type: 'app_uninstalled' });
  }

  tokensRevoked(teamId: string) {
    this.revoke(teamId);
    return this.envelope(teamId, { type: 'tokens_revoked', tokens: { bot: [this.team(teamId).botUserId] } });
  }

  /** Someone clicks a button on one of the bot's messages. */
  click(teamId: string, user: string, sent: SlackSent, label: string) {
    const button = sent.buttons.find((b) => b.label === label);
    if (!button) throw new Error(`no button "${label}" on the message (has ${sent.buttons.map((b) => b.label).join(', ')})`);
    const triggerId = `trig-${++this.seq}`;
    this.triggers.set(triggerId, { at: this.now().getTime(), used: false });
    return {
      type: 'block_actions',
      team: { id: teamId, domain: this.team(teamId).domain },
      user: { id: user, team_id: teamId },
      container: { type: 'message', message_ts: sent.ts, channel_id: sent.channel, is_ephemeral: false },
      trigger_id: triggerId,
      response_url: `https://hooks.slack.test/actions/${teamId}/${this.seq}`,
      channel: { id: sent.channel },
      message: { type: 'message', ts: sent.ts, text: sent.text },
      actions: [{ type: 'button', action_id: button.actionId, block_id: 'actions', value: button.actionId, action_ts: this.nextTs() }],
    };
  }

  /** Someone fills in and submits the last modal opened. */
  submit(teamId: string, user: string, values: Record<string, string>) {
    const view = this.views.at(-1)?.view;
    if (!view) throw new Error('no modal open');
    // Like Slack: every input of the view is in the state, and one left empty is `null`.
    const state: Record<string, Record<string, { type: string; value: string | null }>> = {};
    for (const b of (view.blocks as { type: string; block_id: string; element: { type: string; action_id: string } }[]) ?? []) {
      if (b.type === 'input') state[b.block_id] = { [b.element.action_id]: { type: b.element.type, value: values[b.block_id] || null } };
    }
    return { type: 'view_submission', team: { id: teamId, domain: this.team(teamId).domain }, user: { id: user }, view: { id: `V${++this.seq}`, type: 'modal', callback_id: view.callback_id, private_metadata: view.private_metadata, state: { values: state } } };
  }

  command(teamId: string, user: string, command: string, text = '') {
    return { team_id: teamId, user_id: user, command, text, response_url: `https://hooks.slack.test/commands/${teamId}/${++this.seq}` };
  }

  // ─── The Web API ─────────────────────────────────────────────

  readonly fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.startsWith('https://hooks.slack.test/')) {
      if (this.hooksDown) throw new DOMException('The operation timed out.', 'TimeoutError');
      const body = JSON.parse(String(init?.body ?? '{}')) as { text: string };
      checkMrkdwn(body.text);
      this.responses.push({ url, text: body.text });
      return new Response('ok');
    }
    if (url.startsWith('https://files.slack.test/')) {
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      const file = this.files.get(url);
      // Reading a file's url_private takes the files:read scope.
      const valid = [...this.teams.values()].some((t) => t.token && auth === `Bearer ${t.token}` && t.scopes.includes('files:read'));
      if (!file || !valid) return new Response('<html>sign in</html>', { headers: { 'content-type': 'text/html' } });
      return new Response(file, { headers: { 'content-type': 'text/plain' } });
    }
    const method = url.slice(`${this.hosts.api}/`.length);
    this.calls.push(method);
    const failure = this.failures[0];
    if (failure && method !== 'oauth.v2.access' && (!failure.method || failure.method === method)) {
      if (--failure.count <= 0) this.failures.shift();
      if (failure.network) {
        // The request reaches Slack before the connection drops.
        if (method === 'chat.postMessage') await this.handle(method, init).catch(() => undefined);
        throw new TypeError('fetch failed');
      }
      if (failure.retryAfter) return new Response('', { status: 429, headers: { 'retry-after': String(failure.retryAfter) } });
      return Response.json({ ok: false, error: failure.error ?? 'internal_error' });
    }
    try {
      return Response.json({ ok: true, ...(await this.handle(method, init)) });
    } catch (err) {
      return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };

  private teamFor(init?: RequestInit): FakeTeam {
    const auth = new Headers(init?.headers).get('authorization') ?? '';
    const team = [...this.teams.values()].find((t) => t.token && auth === `Bearer ${t.token}`);
    if (!team) throw new Error('invalid_auth');
    return team;
  }

  /** The scopes a call may use now: an install from before `reactions:write` lacks it. */
  private granted(team: FakeTeam): string[] {
    return team.scopes.filter((s) => this.reactionsScope || s !== 'reactions:write');
  }

  private async handle(method: string, init?: RequestInit): Promise<Record<string, unknown>> {
    const p = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')));
    const contentType = new Headers(init?.headers).get('content-type') ?? '';
    const shape = slackCallErrors(method, p, contentType);
    if (shape.length) throw new Error(shape[0]);
    if (method === 'oauth.v2.access') {
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      if (auth !== `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`) throw new Error('invalid_client_id');
      const grant = this.codes.get(p.code);
      if (!grant) throw new Error('invalid_code');
      this.codes.delete(p.code);
      const team = this.team(grant.teamId);
      team.token = `xoxb-${team.id}-${++this.seq}`;
      // What the install link asked for, as an app created from deploy/slack-manifest.yml grants it.
      team.scopes = [...SLACK_BOT_SCOPES];
      return { access_token: team.token, token_type: 'bot', bot_user_id: team.botUserId, app_id: 'AFAKE', scope: team.scopes.join(','), team: { id: team.id, name: team.name }, enterprise: null, is_enterprise_install: false, authed_user: { id: grant.userId } };
    }
    const team = this.teamFor(init);
    // The call's shape passed above, so the only problem left to find is a scope the install lacks.
    if (slackCallErrors(method, p, contentType, this.granted(team)).length) throw new Error('missing_scope');
    const channelOf = (id: string, mustSee = true) => {
      const c = team.channels.get(id);
      if (!c || (mustSee && c.isPrivate && !c.members.has(team.botUserId))) throw new Error('channel_not_found');
      return c;
    };
    const info = (c: FakeChannel) => ({ id: c.id, name: c.name, is_private: c.isPrivate, is_archived: false, is_member: c.members.has(team.botUserId) });
    switch (method) {
      case 'auth.test':
        return { url: `https://${team.domain}.slack.test/`, team: team.name, user: 'cm', team_id: team.id, user_id: team.botUserId, bot_id: 'BBOT' };
      case 'users.info': {
        const u = team.users.get(p.user);
        if (!u) throw new Error('user_not_found');
        return { user: u };
      }
      case 'users.list':
        return { members: [...team.users.values()], response_metadata: { next_cursor: '' } };
      case 'conversations.list':
        return { channels: [...team.channels.values()].filter((c) => !c.isPrivate || c.members.has(team.botUserId)).map(info), response_metadata: { next_cursor: '' } };
      case 'conversations.info':
        return { channel: info(channelOf(p.channel)) };
      case 'conversations.create': {
        if ([...team.channels.values()].some((c) => c.name === p.name)) throw new Error('name_taken');
        const id = this.addChannel(team.id, p.name, { private: p.is_private === 'true', botIn: true });
        return { channel: info(channelOf(id)) };
      }
      case 'conversations.invite': {
        const c = channelOf(p.channel);
        for (const u of p.users.split(',')) {
          if (!team.users.has(u)) throw new Error('user_not_found');
          c.members.add(u);
        }
        return { channel: info(c) };
      }
      case 'conversations.join': {
        const c = channelOf(p.channel, false);
        if (c.isPrivate) throw new Error('method_not_supported_for_channel_type');
        c.members.add(team.botUserId);
        return { channel: info(c) };
      }
      case 'chat.postMessage':
        return this.post(team, channelOf, p);
      case 'reactions.add': {
        const c = channelOf(p.channel);
        if (!c.messages.has(p.timestamp)) throw new Error('message_not_found');
        if (this.reactions.some((r) => r.channel === c.id && r.ts === p.timestamp && r.name === p.name)) throw new Error('already_reacted');
        this.reactions.push({ teamId: team.id, channel: c.id, ts: p.timestamp, name: p.name });
        return {};
      }
      case 'chat.update': {
        const sent = this.sent.find((s) => s.channel === p.channel && s.ts === p.ts);
        if (!sent) throw new Error('message_not_found');
        const blocks = this.checkBlocks(p.blocks);
        Object.assign(sent, { text: p.text, blocks, buttons: buttonsOf(blocks), edits: sent.edits + 1 });
        return { channel: p.channel, ts: p.ts };
      }
      case 'chat.postEphemeral': {
        const c = channelOf(p.channel);
        if (!c.members.has(p.user)) throw new Error('user_not_in_channel');
        checkMrkdwn(p.text);
        this.ephemeral.push({ channel: p.channel, user: p.user, text: p.text });
        return { message_ts: this.nextTs() };
      }
      case 'views.open': {
        const trigger = this.triggers.get(p.trigger_id);
        if (!trigger || trigger.used || this.now().getTime() - trigger.at > 3_000) throw new Error('expired_trigger_id');
        trigger.used = true;
        const view = JSON.parse(p.view) as Record<string, unknown>;
        checkModal(view);
        this.views.push({ triggerId: p.trigger_id, view });
        return { view: { id: `V${++this.seq}` } };
      }
      default:
        throw new Error(`unknown_method ${method}`);
    }
  }

  private post(team: FakeTeam, channelOf: (id: string) => FakeChannel, p: Record<string, string>): Record<string, unknown> {
    const c = channelOf(p.channel);
    if (!c.members.has(team.botUserId)) throw new Error('not_in_channel');
    if (p.link_names === 'true' || p.link_names === '1') throw new Error('link_names must stay off');
    if (!p.text && !p.blocks) throw new Error('no_text');
    if (p.thread_ts && !c.messages.has(p.thread_ts) && !this.sent.some((s) => s.channel === c.id && s.ts === p.thread_ts)) throw new Error('thread_not_found');
    const blocks = this.checkBlocks(p.blocks);
    checkMrkdwn(p.text ?? '');
    const texts = [p.text ?? '', ...mrkdwnTexts(blocks)];
    const ts = this.nextTs();
    c.messages.set(ts, { user: team.botUserId, text: p.text ?? '', threadTs: p.thread_ts ?? null });
    const pinged = [...new Set(texts.flatMap((t) => [...t.matchAll(/<@([UW][A-Z0-9]+)>/g)].map((m) => m[1])))];
    this.sent.push({ teamId: team.id, channel: c.id, ts, threadTs: p.thread_ts ?? null, text: p.text ?? '', blocks, pinged, broadcast: texts.some((t) => BROADCAST.test(t)), buttons: buttonsOf(blocks), edits: 0 });
    return { channel: c.id, ts };
  }

  private checkBlocks(raw: string | undefined): SlackBlock[] {
    if (!raw) return [];
    const blocks = JSON.parse(raw) as SlackBlock[];
    if (blocks.length > 50) throw new Error('invalid_blocks: more than 50 blocks');
    for (const b of blocks) {
      const text = b.text as { type: string; text: string } | undefined;
      if (b.type === 'section' && (!text?.text || text.text.length > 3_000)) throw new Error('invalid_blocks: section text must be 1 to 3000 characters');
      if (b.type === 'header' && (text?.type !== 'plain_text' || !text.text || text.text.length > L.headerText)) throw new Error('invalid_blocks: header must be plain text of 1 to 150 characters');
      if (b.type === 'context') {
        const els = b.elements as { text?: string }[];
        if (!els.length || els.length > L.contextElements) throw new Error('invalid_blocks: a context block has 1 to 10 elements');
        if (els.some((e) => !e.text?.length || e.text.length > 3_000)) throw new Error('invalid_blocks: context text must be 1 to 3000 characters');
      }
      if (b.type === 'actions') {
        const els = b.elements as { action_id: string; text: { text: string }; value?: string }[];
        if (!els.length || els.length > L.actionsElements) throw new Error('invalid_blocks: an actions block has 1 to 25 elements');
        if (new Set(els.map((e) => e.action_id)).size !== els.length) throw new Error('invalid_blocks: duplicate action_id');
        for (const e of els) {
          if (!e.text.text || e.text.text.length > L.buttonText || e.action_id.length > L.actionId || (e.value ?? '').length > L.buttonValue) throw new Error('invalid_blocks: button text, action_id or value out of range');
        }
      }
    }
    for (const t of mrkdwnTexts(blocks)) checkMrkdwn(t);
    return blocks;
  }
}

const L = SLACK_SPEC.limits as Record<string, number>;

/** A modal as views.open takes it (Slack's modal reference). */
function checkModal(view: Record<string, unknown>): void {
  const text = (key: string) => (view[key] as { type?: string; text?: string } | undefined)?.text;
  if (view.type !== 'modal') throw new Error('invalid_arguments: view.type must be modal');
  if (!text('title') || text('title')!.length > L.modalTitle) throw new Error('invalid_arguments: title must be 1 to 24 characters');
  for (const key of ['submit', 'close']) if (view[key] && (!text(key) || text(key)!.length > L.modalSubmit)) throw new Error(`invalid_arguments: ${key} must be 1 to 24 characters`);
  if (String(view.callback_id ?? '').length > L.callbackId) throw new Error('invalid_arguments: callback_id too long');
  if (String(view.private_metadata ?? '').length > L.privateMetadata) throw new Error('invalid_arguments: private_metadata too long');
  const blocks = (view.blocks as { type: string; block_id?: string; label?: { text?: string }; element?: { action_id?: string } }[]) ?? [];
  if (blocks.length > L.blocksPerModal) throw new Error('invalid_arguments: more than 100 blocks');
  const inputs = blocks.filter((b) => b.type === 'input');
  if (inputs.length && !view.submit) throw new Error('invalid_arguments: a modal with inputs needs submit');
  if (new Set(blocks.map((b) => b.block_id)).size !== blocks.length) throw new Error('invalid_arguments: duplicate block_id');
  for (const b of inputs) {
    if (!b.label?.text || b.label.text.length > L.inputLabel) throw new Error('invalid_arguments: input label must be 1 to 2000 characters');
    if (!b.element?.action_id || b.element.action_id.length > L.actionId) throw new Error('invalid_arguments: input needs an action_id');
  }
}

/** The mrkdwn in blocks, where mentions and links are parsed. */
function mrkdwnTexts(blocks: SlackBlock[]): string[] {
  return blocks.flatMap((b) => {
    const text = b.text as { type: string; text: string } | undefined;
    const elements = (b.elements as { type: string; text?: string }[] | undefined) ?? [];
    return [...(text?.type === 'mrkdwn' ? [text.text] : []), ...(b.type === 'context' ? elements.filter((e) => e.type === 'mrkdwn').map((e) => e.text ?? '') : [])];
  });
}

function buttonsOf(blocks: SlackBlock[]): SlackSent['buttons'] {
  return blocks
    .filter((b) => b.type === 'actions')
    .flatMap((b) => (b.elements as { text: { text: string }; action_id: string; url?: string }[]).map((e) => ({ label: e.text.text, actionId: e.action_id, url: e.url })));
}
