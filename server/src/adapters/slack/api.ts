import { PlatformError } from '../../ports';

/** The Slack Web API types the product reads. Fields Slack sends but the product ignores are left out. */

export interface SlackUser {
  id: string;
  team_id?: string;
  name?: string;
  real_name?: string;
  deleted?: boolean;
  is_bot?: boolean;
  is_app_user?: boolean;
  is_admin?: boolean;
  is_owner?: boolean;
  is_primary_owner?: boolean;
  profile?: { display_name?: string; real_name?: string };
}

export interface SlackChannel {
  id: string;
  name?: string;
  is_private?: boolean;
  is_archived?: boolean;
  is_member?: boolean;
  is_im?: boolean;
  is_mpim?: boolean;
}

export interface SlackFile {
  id: string;
  name?: string;
  mimetype?: string;
  size?: number;
  url_private?: string;
}

export interface SlackMessageEvent {
  type: 'message';
  subtype?: string;
  channel: string;
  channel_type?: string;
  user?: string;
  bot_id?: string;
  app_id?: string;
  text?: string;
  ts: string;
  thread_ts?: string;
  files?: SlackFile[];
  /** message_changed: the message as it is now. */
  message?: { ts: string; text?: string; user?: string; bot_id?: string; thread_ts?: string };
  /** message_deleted */
  deleted_ts?: string;
}

/** A Block Kit block, as sent. */
export type SlackBlock = Record<string, unknown>;

export interface SlackPostResult {
  channel: string;
  ts: string;
}

export interface SlackOAuthAccess {
  access_token: string;
  bot_user_id: string;
  app_id: string;
  scope?: string;
  team: { id: string; name: string };
  enterprise?: { id: string } | null;
  is_enterprise_install?: boolean;
  authed_user: { id: string };
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/** Where Slack lives; the simulator points these at FakeSlack. */
export interface SlackHosts {
  /** Web API base, as `https://slack.com/api`. */
  api: string;
  /** Hosts Slack's own links use: `response_url` and file downloads must be on one of these. */
  trusted: RegExp;
}

export const SLACK_HOSTS: SlackHosts = { api: 'https://slack.com/api', trusted: /^https:\/\/([a-z0-9-]+\.)*slack\.com\// };

/**
 * A thin client for one Slack workspace's bot token. Every call is form-encoded, which every
 * method accepts; structured arguments (blocks, views) go as JSON strings. Retries are off: a
 * timeout could mean the message was posted, and the outbox decides what happens next.
 */
export class SlackApi {
  constructor(
    private token: string,
    private fetchFn: FetchFn = fetch,
    readonly hosts: SlackHosts = SLACK_HOSTS,
  ) {}

  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    return slackCall<T>(this.fetchFn, this.hosts, method, params, { authorization: `Bearer ${this.token}` });
  }

  authTest(): Promise<{ user_id: string; team_id: string; team: string; url: string; bot_id?: string }> {
    return this.call('auth.test');
  }

  async userInfo(userId: string): Promise<SlackUser | null> {
    try {
      return (await this.call<{ user: SlackUser }>('users.info', { user: userId })).user;
    } catch (err) {
      if (err instanceof PlatformError && /user_not_found|user_not_visible/.test(err.message)) return null;
      throw err;
    }
  }

  /** Every page of a list method, up to `max` items. */
  private async pages<T>(method: string, key: string, params: Record<string, unknown>, max = 10_000): Promise<T[]> {
    const out: T[] = [];
    let cursor = '';
    do {
      const page = await this.call<Record<string, T[]> & { response_metadata?: { next_cursor?: string } }>(method, { ...params, limit: 200, ...(cursor ? { cursor } : {}) });
      out.push(...(page[key] ?? []));
      cursor = page.response_metadata?.next_cursor ?? '';
    } while (cursor && out.length < max);
    return out;
  }

  /** Every person in the workspace. */
  users(): Promise<SlackUser[]> {
    return this.pages<SlackUser>('users.list', 'members', {});
  }

  /** Public channels, and the private ones the bot was invited to. */
  channels(): Promise<SlackChannel[]> {
    return this.pages<SlackChannel>('conversations.list', 'channels', { types: 'public_channel,private_channel', exclude_archived: true });
  }

  async channelInfo(channelId: string): Promise<SlackChannel | null> {
    try {
      return (await this.call<{ channel: SlackChannel }>('conversations.info', { channel: channelId })).channel;
    } catch (err) {
      if (err instanceof PlatformError && err.code === 'unknown_channel') return null;
      throw err;
    }
  }

  async createChannel(name: string, isPrivate: boolean): Promise<SlackChannel> {
    return (await this.call<{ channel: SlackChannel }>('conversations.create', { name, is_private: isPrivate })).channel;
  }

  async invite(channelId: string, userIds: string[]): Promise<void> {
    await this.call('conversations.invite', { channel: channelId, users: userIds.join(',') });
  }

  async join(channelId: string): Promise<void> {
    await this.call('conversations.join', { channel: channelId });
  }

  postMessage(params: { channel: string; text: string; blocks?: SlackBlock[]; thread_ts?: string }): Promise<SlackPostResult> {
    // Links and mentions are written out by the renderer; Slack must not turn names into pings.
    return this.call('chat.postMessage', { ...params, unfurl_links: false, unfurl_media: false, link_names: false });
  }

  async update(params: { channel: string; ts: string; text: string; blocks?: SlackBlock[] }): Promise<void> {
    await this.call('chat.update', { ...params, link_names: false });
  }

  /** A message only `user` sees, answering their own action. */
  async postEphemeral(channel: string, user: string, text: string): Promise<void> {
    await this.call('chat.postEphemeral', { channel, user, text });
  }

  async openView(triggerId: string, view: Record<string, unknown>): Promise<void> {
    await this.call('views.open', { trigger_id: triggerId, view });
  }

  /** Answers a click or command through the `response_url` Slack gave with it. */
  async respond(responseUrl: string, body: { text: string; response_type?: 'ephemeral'; replace_original?: boolean }): Promise<void> {
    if (!this.hosts.trusted.test(responseUrl)) throw new PlatformError('other', 'Not a Slack response URL');
    await this.fetchFn(responseUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ response_type: 'ephemeral', replace_original: false, ...body }), signal: AbortSignal.timeout(10_000) });
  }

  /** A file a member attached, refusing anything over `maxBytes`. Only Slack's own hosts get the token. */
  async download(url: string, maxBytes: number): Promise<Uint8Array | null> {
    if (!this.hosts.trusted.test(url)) return null;
    const res = await this.fetchFn(url, { headers: { authorization: `Bearer ${this.token}` }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!res.ok || Number(res.headers.get('content-length') ?? 0) > maxBytes) return null;
    // Without a valid token Slack answers 200 with its sign-in page.
    if ((res.headers.get('content-type') ?? '').startsWith('text/html')) return null;
    const body = new Uint8Array(await res.arrayBuffer());
    return body.byteLength > 0 && body.byteLength <= maxBytes ? body : null;
  }
}

/** Trades an install's OAuth code for the workspace's bot token. */
export function oauthAccess(fetchFn: FetchFn, hosts: SlackHosts, input: { clientId: string; clientSecret: string; code: string; redirectUri: string }): Promise<SlackOAuthAccess> {
  const basic = Buffer.from(`${input.clientId}:${input.clientSecret}`).toString('base64');
  return slackCall<SlackOAuthAccess>(fetchFn, hosts, 'oauth.v2.access', { code: input.code, redirect_uri: input.redirectUri }, { authorization: `Basic ${basic}` });
}

async function slackCall<T>(fetchFn: FetchFn, hosts: SlackHosts, method: string, params: Record<string, unknown>, headers: Record<string, string>): Promise<T> {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    form.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  let res: Response;
  try {
    res = await fetchFn(`${hosts.api}/${method}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new PlatformError('unconfirmed', `Slack ${method} failed: ${err instanceof Error ? err.name : 'network error'}`);
  }
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('retry-after'));
    throw new PlatformError('rate_limited', `Slack ${method}: rate limited`, (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 30) * 1_000);
  }
  const body = (await res.json().catch(() => null)) as ({ ok: boolean; error?: string } & Record<string, unknown>) | null;
  if (body?.ok) return body as T;
  // Only Slack's own error reply proves the call did nothing; a cut-off or proxy response doesn't.
  if (!body) throw new PlatformError('unconfirmed', `Slack ${method}: unreadable response (HTTP ${res.status})`);
  throw toPlatformError(method, body.error ?? `HTTP ${res.status}`);
}

export function toPlatformError(method: string, error: string): PlatformError {
  const message = `Slack ${method}: ${error}`;
  if (/^(channel_not_found|is_archived)$/.test(error)) return new PlatformError('unknown_channel', message);
  if (/^(message_not_found|cant_update_message|thread_not_found)$/.test(error)) return new PlatformError('unknown_message', message);
  if (/^(not_in_channel|missing_scope|not_authed|invalid_auth|account_inactive|token_revoked|token_expired|no_permission|restricted_action|access_denied|team_access_not_granted|ekm_access_denied)$/.test(error)) return new PlatformError('missing_access', message);
  if (error === 'ratelimited') return new PlatformError('rate_limited', message, 30_000);
  // Slack's docs say "it's possible some aspect of the operation succeeded" for these two.
  if (error === 'fatal_error' || error === 'internal_error') return new PlatformError('unconfirmed', message);
  return new PlatformError('other', message);
}
