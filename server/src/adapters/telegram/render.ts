import type { CardButton, CardView } from '../../ports';
import type { TgInlineButton } from './api';

/**
 * Stored text is Discord markdown. Telegram gets HTML (parse mode HTML), built so that nothing
 * a member or the model wrote can become markup, a link or a ping (rule 3):
 *
 * - everything is escaped; only the markdown below turns into tags;
 * - `<@id>` becomes a mention link only for allowed ids, otherwise the person's plain name;
 * - every other `@username` is broken with a zero-width space, since Telegram pings it;
 * - `[label](url)` becomes a link only for http(s) URLs.
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => esc(s).replace(/"/g, '&quot;');

/** Marks a placeholder; stripped from input first, so text can't forge one. */
const MARK = '\u0000';

export interface RenderOptions {
  /** Users who may be pinged. */
  allowedUserIds: string[];
  /** Display names for `<@id>` mentions, by id. */
  names: Map<string, string>;
}

/** Ids mentioned as `<@id>` in stored text. */
export function mentionedIds(text: string): string[] {
  return [...new Set([...text.matchAll(/<@!?([\w:-]+)>/g)].map((m) => m[1]))];
}

/** Discord's small text ("-# …") in italics, a heading in bold, anything else as it is. */
function formatLine(line: string): string {
  const small = line.match(/^-# (.*)$/);
  if (small) return `<i>${small[1]}</i>`;
  const heading = line.match(/^#{1,3} (.*)$/);
  if (heading) return `<b>${heading[1]}</b>`;
  return line;
}

export function renderText(markdown: string, opts: RenderOptions): string {
  const slots: string[] = [];
  const slot = (html: string) => `${MARK}${slots.push(html) - 1}${MARK}`;
  let s = markdown.replaceAll(MARK, '');
  s = s.replace(/`([^`\n]+)`/g, (_, code: string) => slot(`<code>${esc(code)}</code>`));
  s = s.replace(/<@!?([\w:-]+)>/g, (_, id: string) => {
    const name = esc(opts.names.get(id) ?? 'someone');
    return slot(opts.allowedUserIds.includes(id) && /^\d+$/.test(id) ? `<a href="tg://user?id=${id}">${name}</a>` : name);
  });
  // Discord's "<https://…>" (a link without a preview) is a plain link here.
  s = s.replace(/<(https?:\/\/[^\s>]+)>/g, '$1');
  s = s.replace(/\[([^\]\n]+)\]\(\s*([^)\s]+)\s*\)/g, (whole, label: string, url: string) =>
    /^https?:\/\//i.test(url) ? slot(`<a href="${escAttr(url)}">${esc(label).replace(/@/g, '@​')}</a>`) : label,
  );
  s = esc(s);
  s = s.replace(/@(?=[A-Za-z0-9_])/g, '@​');
  const styled = s
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/__([^_\n]+)__/g, '<u>$1</u>')
    .replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
  // Markers that cross ("**a __b** c__") would make tags overlap, which Telegram refuses: keep them as text.
  s = nested(styled) ? styled : s;

  const lines: string[] = [];
  let quote: string[] = [];
  const flush = () => {
    if (quote.length) lines.push(`<blockquote>${quote.join('\n')}</blockquote>`);
    quote = [];
  };
  for (const line of s.split('\n')) {
    const q = line.match(/^&gt; ?(.*)$/);
    if (q) {
      quote.push(q[1]);
      continue;
    }
    flush();
    lines.push(formatLine(line));
  }
  flush();
  return lines.join('\n').replace(new RegExp(`${MARK}(\\d+)${MARK}`, 'g'), (_, i: string) => slots[Number(i)]);
}

/** Whether the b, u and s tags close in the order they opened. */
function nested(html: string): boolean {
  const open: string[] = [];
  for (const [, close, tag] of html.matchAll(/<(\/?)([bus])>/g)) {
    if (!close) open.push(tag);
    else if (open.pop() !== tag) return false;
  }
  return open.length === 0;
}

function renderTitle(view: CardView): string {
  const title = esc(view.title.slice(0, 256));
  return view.url && /^https?:\/\//i.test(view.url) ? `<b><a href="${escAttr(view.url)}">${title}</a></b>` : `<b>${title}</b>`;
}

/** Telegram's limit, less room for the separators between a message's text and its card. */
const CARD_BUDGET = 4_000;

/**
 * A card as one message: bold title, description, each field as a bold name over its value,
 * footer in italics. Long text is cut until the card fits, since names and the zero-width spaces
 * that break @usernames make the HTML's text longer than the card's.
 */
export function renderCard(view: CardView, opts: RenderOptions): string {
  for (let description = 1_600, field = 250; ; description = Math.floor(description / 2), field = Math.floor(field / 2)) {
    const parts = [renderTitle(view)];
    if (view.description) parts.push(renderText(view.description.slice(0, description), opts));
    for (const f of view.fields.slice(0, 6)) parts.push(`<b>${esc(f.name.slice(0, 50))}</b>\n${renderText((f.value || '—').slice(0, field), opts)}`);
    if (view.footer) parts.push(`<i>${esc(view.footer.slice(0, 300))}</i>`);
    const html = parts.join('\n\n');
    if (visibleLength(html) <= CARD_BUDGET || field < 10) return html;
  }
}

/** Telegram allows 64 bytes of callback data; card ids and actions fit in about 50. */
const MAX_CALLBACK_BYTES = 64;

/** Card buttons as an inline keyboard, two to a row. */
export function renderKeyboard(buttons: CardButton[] = []): TgInlineButton[][] {
  const keys: TgInlineButton[] = [];
  for (const b of buttons) {
    if (b.style === 'link') {
      if (b.url && /^https?:\/\//i.test(b.url)) keys.push({ text: b.label, url: b.url });
    } else if (Buffer.byteLength(b.customId) <= MAX_CALLBACK_BYTES) keys.push({ text: b.label, callback_data: b.customId });
  }
  const rows: TgInlineButton[][] = [];
  for (let i = 0; i < keys.length; i += 2) rows.push(keys.slice(i, i + 2));
  return rows;
}

/** The text Telegram counts toward its 4,096-character limit: the HTML without tags, unescaped. */
export function visibleLength(html: string): number {
  return html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, '_').length;
}
