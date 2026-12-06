import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';

export interface ExtractedPage {
  title: string;
  /** Plain text with `## heading` lines kept, so the chunker can split on sections. */
  text: string;
  links: string[];
}

const BLOCK_TAGS = new Set(['P', 'LI', 'PRE', 'BLOCKQUOTE', 'TD', 'TH', 'DT', 'DD', 'FIGCAPTION']);

const squash = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

/** An anchor's public destination, absolute, or null for in-page, mail and script links. */
function hrefOf(a: Element): string | null {
  const href = a.getAttribute('href')?.trim();
  if (!href || href.startsWith('#')) return null;
  try {
    const url = new URL(href, a.ownerDocument.baseURI);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * An element's text with its links kept as Markdown, so a "Download on the App Store" button keeps
 * the store URL the bot needs to give members.
 */
function inline(node: Node): string {
  let out = '';
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) out += child.textContent ?? '';
    else if (child.nodeType === 1) {
      const el = child as Element;
      if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
      const href = el.tagName === 'A' ? hrefOf(el) : null;
      const text = inline(el).replace(/\s+/g, ' ').trim();
      if (href) out += ` ${markdownLink(text, href)} `;
      else if (el.tagName === 'BR' || text) out += ` ${text} `;
    }
  }
  return out;
}

const inlineText = (el: Element) => inline(el).replace(/\s+/g, ' ').trim();

/** `[text](url)`, or the bare URL when the link's text is empty or the URL itself. */
const markdownLink = (text: string, href: string) => (text && text !== href ? `[${text}](${href})` : href);

function walk(node: Node, out: string[]): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NAV' || tag === 'FOOTER') continue;
    if (/^H[1-4]$/.test(tag)) {
      const text = squash(el);
      if (text) out.push(`\n## ${text}\n`);
    } else if (tag === 'PRE') {
      out.push(`\n${(el.textContent ?? '').trim()}\n`);
    } else if (BLOCK_TAGS.has(tag)) {
      const text = inlineText(el);
      if (text) out.push(tag === 'LI' ? `- ${text}` : text);
    } else if (tag === 'A') {
      // A link outside any paragraph: a button or a card.
      const href = hrefOf(el);
      const text = inlineText(el);
      if (href) out.push(markdownLink(text, href));
      else if (text) out.push(text);
    } else {
      walk(el, out);
    }
  }
}

export function extractHtml(html: string, url: string): ExtractedPage {
  const dom = new JSDOM(html, { url });
  const doc = dom.window.document;
  const links = Array.from(doc.querySelectorAll('a[href]'))
    .map((a) => {
      try {
        return new URL((a as HTMLAnchorElement).getAttribute('href') ?? '', url).toString();
      } catch {
        return '';
      }
    })
    .filter(Boolean);
  const titleTag = doc.querySelector('h1')?.textContent?.trim() || doc.title?.trim() || url;
  const article = new Readability(doc.cloneNode(true) as Document, { keepClasses: false }).parse();
  const out: string[] = [];
  if (article?.content) {
    const frag = new JSDOM(`<body>${article.content}</body>`, { url }).window.document.body;
    walk(frag, out);
  }
  if (out.join(' ').trim().length < 80) {
    out.length = 0;
    walk(doc.body, out);
  }
  const text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { title: article?.title?.trim() || titleTag, text, links };
}

/** Markdown from a repo: keep headings as `##` lines and drop front matter. */
export function extractMarkdown(markdown: string, fallbackTitle: string): ExtractedPage {
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n/, '');
  const h1 = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const text = body.replace(/^#{1,6}\s+(.+)$/gm, '\n## $1\n').replace(/\n{3,}/g, '\n\n').trim();
  return { title: h1 || fallbackTitle, text, links: [] };
}
