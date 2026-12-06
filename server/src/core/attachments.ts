import { limits } from '../config/limits';
import type { CommunityMessage } from '../generated/prisma/client';
import type { PlatformAttachment } from '../ports';
import type { Ctx } from './context';
import { platformLabel, platformOf } from './community';
import { forType } from './communityTypes';
import { attachmentSchema, ATTACHMENT_SYSTEM, DOCUMENT_SYSTEM, forPlatform, untrusted } from './prompts';
import { communityTypeOf } from './workspace';

/** The image types Claude reads. */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const TEXT_FILE = /\.(txt|log|json|md|csv|ya?ml|xml|toml|ini)$/i;
const PDF_FILE = /\.pdf$/i;
/** Attachments are only fetched from Discord's own CDN, or through the adapter for platforms that give a file reference. */
const CDN_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
/** A file only the adapter can fetch: a Telegram file id, or a Slack private URL that needs the bot token. */
const FILE_REF = /^(tg-file:[\w-]+|slack-file:https:\/\/\S+)$/;

function mediaType(a: PlatformAttachment): string {
  return a.contentType?.split(';')[0].trim().toLowerCase() ?? '';
}

function kindOf(a: PlatformAttachment): 'image' | 'pdf' | 'file' | null {
  const type = mediaType(a);
  if (IMAGE_TYPES.has(type)) return 'image';
  if (type === 'application/pdf' || PDF_FILE.test(a.name)) return 'pdf';
  if (type.startsWith('text/') || type === 'application/json' || TEXT_FILE.test(a.name)) return 'file';
  return null;
}

function fromDiscordCdn(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && CDN_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

/** Screenshots, PDFs and small text files such as logs, from a place the bot may fetch them. */
function readable(a: PlatformAttachment): boolean {
  return Boolean(kindOf(a)) && a.size <= limits.attachmentMaxBytes && (fromDiscordCdn(a.url) || FILE_REF.test(a.url));
}

/**
 * An attachment as stored on a message. `read: false` marks one kept only to be noted by name;
 * `opened` is set once the bot has looked at it: false when it couldn't or wouldn't read it.
 */
type StoredAttachment = PlatformAttachment & { read?: false; opened?: boolean };

/**
 * The attachments kept with a message: up to a few to read, then up to a few more to note by name
 * (a zip, a video, a file too large, or one readable file too many), so the bot knows they're there.
 */
export function keptAttachments(list: PlatformAttachment[]): StoredAttachment[] {
  const toRead = list.filter(readable).slice(0, limits.attachmentsPerMessage);
  const others = list.filter((a) => !toRead.includes(a)).slice(0, limits.attachmentsPerMessage);
  return [...toRead, ...others.map((a) => ({ ...a, read: false as const }))];
}

/** The stored attachments, already narrowed by `keptAttachments` at intake. */
function attachmentsOf(m: Pick<CommunityMessage, 'attachments'>): StoredAttachment[] {
  return Array.isArray(m.attachments) ? (m.attachments as unknown as StoredAttachment[]) : [];
}

/** A stored message that has attachments nobody has read yet. */
export function hasUnreadAttachments(m: Pick<CommunityMessage, 'attachments' | 'attachmentText'>): boolean {
  return m.attachmentText === null && attachmentsOf(m).length > 0;
}

/** The member attached a file the bot couldn't read: the team can open it from the message. */
export function hasUnopenedAttachment(m: Pick<CommunityMessage, 'attachments'>): boolean {
  return attachmentsOf(m).some((a) => a.opened === false);
}

/**
 * What the free prefilter judges: what they said, plus what their attachments show when the bot
 * could open any. A GIF or a video meme the bot can't open is as trivial as an emoji.
 */
export function triageText(m: Pick<CommunityMessage, 'content' | 'attachmentText' | 'attachments'>): string {
  return attachmentsOf(m).some((a) => a.opened !== false) ? messageText(m) : m.content;
}

/** What a member said, followed by what their screenshots and files show. Everything downstream reads this, not `content`. */
export function messageText(m: Pick<CommunityMessage, 'content' | 'attachmentText'>): string {
  return m.attachmentText ? `${m.content}\n\n${m.attachmentText}`.trim() : m.content;
}

async function download(ctx: Ctx, m: CommunityMessage, url: string): Promise<Uint8Array | null> {
  if (FILE_REF.test(url)) {
    const { platform } = await platformOf(ctx, m.communityId);
    return (await platform.downloadFile?.(url, limits.attachmentMaxBytes).catch(() => null)) ?? null;
  }
  if (!fromDiscordCdn(url)) return null;
  try {
    const res = await ctx.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const body = new Uint8Array(await res.arrayBuffer());
    return body.byteLength > 0 && body.byteLength <= limits.attachmentMaxBytes ? body : null;
  } catch {
    return null;
  }
}

/**
 * Reads a member's screenshots and PDFs (with the model) and text files (as they are) into text,
 * so a bare @mention with a screenshot of an error is triaged like a typed bug report, and a
 * feature list in a PDF is filed with its contents. A file the bot can't fetch or read is noted
 * by name ("not opened") and marked `opened: false`, so it never asks for details the member
 * already attached.
 */
export async function readAttachments(ctx: Ctx, m: CommunityMessage): Promise<{ text: string; attachments: StoredAttachment[] }> {
  const parts: string[] = [];
  const looked: StoredAttachment[] = [];
  const label = platformLabel((await platformOf(ctx, m.communityId)).community.platform);
  for (const a of attachmentsOf(m)) {
    const name = a.name.replace(/["\r\n[\]]/g, '').slice(0, 100);
    const kind = a.read !== false && readable(a) ? kindOf(a) : null;
    const text = kind ? await readOne(ctx, m, a, kind, label) : null;
    const head = `[Attached ${kind === 'image' ? 'image' : 'file'} "${name}"`;
    if (text === null) parts.push(`${head}, not opened]`);
    else if (text) parts.push(`${head}]\n${text.slice(0, limits.attachmentTextMaxChars)}`);
    looked.push({ ...a, opened: text !== null });
  }
  return { text: parts.join('\n\n'), attachments: looked };
}

/**
 * A PDF's page count from its page tree, or 0 when it can't be told without parsing (pages in
 * compressed object streams). Only a guard on cost: the model reads the file itself.
 */
export function pdfPages(body: Uint8Array): number {
  const raw = new TextDecoder('latin1').decode(body);
  const pages = raw.match(/\/Type\s*\/Page(?![a-z])/gi)?.length ?? 0;
  const counted = Math.max(0, ...[...raw.matchAll(/\/Count\s+(\d+)/g)].map((x) => Number(x[1])));
  return Math.max(pages, counted);
}

/** One attachment as text ('' when there's nothing in it to tell), or null when it can't be fetched or read. */
async function readOne(ctx: Ctx, m: CommunityMessage, a: PlatformAttachment, kind: 'image' | 'pdf' | 'file', label: string): Promise<string | null> {
  const body = await download(ctx, m, a.url);
  if (!body) return null;
  if (kind === 'file') return new TextDecoder().decode(body).slice(0, limits.attachmentTextMaxChars).trim();
  const pdf = kind === 'pdf';
  // Each page costs a few thousand tokens; a long manual is noted, not read.
  if (pdf && pdfPages(body) > limits.pdfMaxPages) return null;
  const out = await ctx.llm.structured({
    route: 'attachments',
    workspaceId: m.workspaceId,
    schemaName: 'attachment',
    schema: attachmentSchema,
    system: forPlatform(forType(pdf ? DOCUMENT_SYSTEM : ATTACHMENT_SYSTEM, await communityTypeOf(ctx, m.workspaceId), 'attachment'), label),
    prompt: `The message it was attached to:\n${untrusted(`${label.toLowerCase()} message`, m.content.slice(0, 2_000))}`,
    files: [{ data: body, mediaType: pdf ? 'application/pdf' : mediaType(a) }],
    maxOutputTokens: pdf ? 900 : 500,
  });
  return out ? out.text.trim() : null;
}
