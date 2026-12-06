import type { CardButton, CardView } from '../../ports';
import type { SlackBlock } from './api';

/**
 * Stored text is Discord markdown. Slack gets mrkdwn in Block Kit, built so that nothing a member
 * or the model wrote can become a ping or a link (rule 3):
 *
 * - `&`, `<` and `>` are escaped everywhere, so `<!channel>`, `<!here>`, `<!subteam^…>` and
 *   `<@U…>` typed as text stay text; Slack only parses those inside angle brackets;
 * - `<@id>` becomes a mention only for allowed ids, otherwise the person's plain name;
 * - `[label](url)` becomes a link only for http(s) URLs;
 * - messages go out with `link_names` off, so a bare `@name` never pings.
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Marks a placeholder; stripped from input first, so text can't forge one. */
const MARK = '\u0000';
const BOLD = '\u0001';

/** Slack's limit on a section's text. */
export const SECTION_MAX = 3_000;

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

const isSlackUserId = (id: string) => /^[UW][A-Z0-9]{2,}$/.test(id);

/** `<url|label>`, with a label already escaped. A `|` would end the URL or the label early. */
const link = (url: string, label: string) => `<${esc(url).replace(/\|/g, '%7C')}|${label.replace(/\|/g, '¦')}>`;

export function renderText(markdown: string, opts: RenderOptions): string {
  const slots: string[] = [];
  const slot = (text: string) => `${MARK}${slots.push(text) - 1}${MARK}`;
  let s = markdown.replaceAll(MARK, '').replaceAll(BOLD, '');
  s = s.replace(/`([^`\n]+)`/g, (_, code: string) => slot(`\`${esc(code)}\``));
  s = s.replace(/<@!?([\w:-]+)>/g, (_, id: string) => slot(opts.allowedUserIds.includes(id) && isSlackUserId(id) ? `<@${id}>` : esc(opts.names.get(id) ?? 'someone')));
  // Discord's "<https://…>" (a link without a preview) is a plain link here.
  s = s.replace(/<(https?:\/\/[^\s>]+)>/g, '$1');
  s = s.replace(/\[([^\]\n]+)\]\(\s*([^)\s]+)\s*\)/g, (whole, label: string, url: string) =>
    /^https?:\/\//i.test(url) ? slot(link(url, esc(label))) : label,
  );
  s = esc(s);
  s = s.replace(/\*\*([^*\n]+)\*\*/g, `${BOLD}$1${BOLD}`);
  s = s.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, '$1_$2_');
  s = s.replace(/__([^_\n]+)__/g, '_$1_');
  s = s.replace(/~~([^~\n]+)~~/g, '~$1~');
  s = s.replaceAll(BOLD, '*');
  s = s
    .split('\n')
    .map((line) => {
      const small = line.match(/^-# (.*)$/);
      if (small) return `_${small[1]}_`;
      const heading = line.match(/^#{1,3} (.*)$/);
      return heading ? `*${heading[1]}*` : line;
    })
    .join('\n');
  return s.replace(new RegExp(`${MARK}(\\d+)${MARK}`, 'g'), (_, i: string) => slots[Number(i)]);
}

/** Where to cut text so it fits `max` with room for "…": a line or word boundary when one is near. */
function cutAt(text: string, max: number): number {
  if (text.length <= max) return text.length;
  const cut = text.slice(0, max - 1);
  const at = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '));
  return at > max * 0.8 ? at : max - 1;
}

/** Cuts text to fit a block. */
function fit(text: string, max: number): string {
  const n = cutAt(text, max);
  return n === text.length ? text : `${text.slice(0, n)}…`;
}

/** Splits mrkdwn into section blocks of at most SECTION_MAX characters each. */
function sections(text: string): SlackBlock[] {
  const out: SlackBlock[] = [];
  let rest = text;
  while (rest.trim()) {
    const n = cutAt(rest, SECTION_MAX);
    out.push({ type: 'section', text: { type: 'mrkdwn', text: rest.slice(0, n) } });
    rest = rest.slice(n);
  }
  return out;
}

/**
 * A message as blocks: the text as sections, and trailing "-# " lines (the automated-reply
 * footer) as a context block. `text` is the notification and screen-reader fallback.
 */
export function renderMessage(markdown: string, opts: RenderOptions): { text: string; blocks: SlackBlock[] } {
  const lines = markdown.split('\n');
  const footer: string[] = [];
  while (lines.length && /^-# /.test(lines[lines.length - 1])) footer.unshift(lines.pop()!.slice(3));
  const body = renderText(lines.join('\n').trimEnd(), opts);
  const blocks = sections(body);
  // Slack refuses an empty text object, so blank footer lines are left out.
  const notes = footer.map((f) => fit(renderText(f, opts), 2_000)).filter((t) => t.trim());
  if (notes.length) blocks.push({ type: 'context', elements: notes.slice(0, 10).map((text) => ({ type: 'mrkdwn', text })) });
  return { text: fit(body || renderText(footer.join(' '), opts), SECTION_MAX), blocks };
}

/** A card's title as notification text: escaped like everything else, so it can't ping. */
export function cardFallback(view: CardView): string {
  return esc(view.title.slice(0, 150)) || 'Card';
}

/** A card: title, description, each field as a bold name over its value, footer as context. */
export function renderCard(view: CardView, opts: RenderOptions): SlackBlock[] {
  const blocks: SlackBlock[] = [];
  const title = esc(view.title.slice(0, 150));
  if (view.url && /^https?:\/\//i.test(view.url)) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `*${link(view.url, title)}*` } });
  else blocks.push({ type: 'header', text: { type: 'plain_text', text: view.title.slice(0, 150) || 'Card', emoji: true } });
  if (view.description) blocks.push(...sections(fit(renderText(view.description, opts), SECTION_MAX)));
  for (const f of view.fields.slice(0, 10)) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: fit(`*${esc(f.name.slice(0, 100))}*\n${renderText(f.value || '—', opts)}`, 2_000) } });
  if (view.footer) blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: esc(view.footer.slice(0, 300)) }] });
  return blocks;
}

const STYLES: Partial<Record<CardButton['style'], string>> = { primary: 'primary', success: 'primary', danger: 'danger' };

/** Card buttons as an actions block. A link button carries `link:` so a click on it is ignored. */
export function renderButtons(buttons: CardButton[] = []): SlackBlock[] {
  const elements = buttons.slice(0, 25).flatMap((b, i): SlackBlock[] => {
    const text = { type: 'plain_text', text: b.label.slice(0, 75), emoji: true };
    if (b.style === 'link') return b.url && /^https?:\/\//i.test(b.url) ? [{ type: 'button', text, url: b.url, action_id: `link:${i}` }] : [];
    const style = STYLES[b.style];
    return [{ type: 'button', text, action_id: b.customId.slice(0, 255), value: b.customId.slice(0, 2_000), ...(style ? { style } : {}) }];
  });
  return elements.length ? [{ type: 'actions', elements }] : [];
}
