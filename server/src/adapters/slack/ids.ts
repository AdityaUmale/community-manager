/**
 * Slack ids as the product stores them (docs/platforms-plan.md P5). A message's `ts` is unique only
 * within its channel, so messages are `<channel>:<ts>`. A thread is the message it hangs off,
 * `<channel>:<thread_ts>`, the same id as that message, as on Discord. A channel is its own id.
 */

const TS = /^\d{6,}\.\d{6}$/;

export function messageKey(channel: string, ts: string): string {
  return `${channel}:${ts}`;
}

export function parseMessageKey(key: string): { channel: string; ts: string } | null {
  const [channel, ts, extra] = key.split(':');
  return channel && ts && extra === undefined && /^[A-Z0-9]+$/.test(channel) && TS.test(ts) ? { channel, ts } : null;
}

/** A channel, or a thread in it. */
export function channelKey(channel: string, threadTs?: string | null): string {
  return threadTs ? messageKey(channel, threadTs) : channel;
}

export function parseChannelKey(key: string): { channel: string; threadTs: string | null } | null {
  if (/^[A-Z0-9]+$/.test(key)) return { channel: key, threadTs: null };
  const msg = parseMessageKey(key);
  return msg ? { channel: msg.channel, threadTs: msg.ts } : null;
}

/** A link that opens the message in Slack; a reply in a thread opens the thread. */
export function slackMessageUrl(domain: string | undefined, channelId: string, messageId: string): string {
  const msg = parseMessageKey(messageId);
  const where = parseChannelKey(channelId);
  if (!msg || !domain) return '';
  const url = `https://${domain}.slack.com/archives/${msg.channel}/p${msg.ts.replace('.', '')}`;
  return where?.threadTs && where.threadTs !== msg.ts ? `${url}?thread_ts=${where.threadTs}&cid=${msg.channel}` : url;
}
