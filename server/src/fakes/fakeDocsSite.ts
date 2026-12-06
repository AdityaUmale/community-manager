import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

export const DOCS_DIR = path.resolve(import.meta.dirname, '../../evals/datasets/docs-site/pages');

export interface DocsPage {
  path: string;
  title: string;
  markdown: string;
}

export function loadDocsPages(dir = DOCS_DIR): DocsPage[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => {
      const raw = fs.readFileSync(path.join(dir, f), 'utf8');
      const fm = raw.match(/^---\n([\s\S]*?)\n---\n/);
      const meta = Object.fromEntries((fm?.[1] ?? '').split('\n').map((l) => l.split(/:\s*/, 2) as [string, string]));
      return { path: meta.path ?? `/${f.replace(/\.md$/, '')}`, title: meta.title ?? f, markdown: raw.slice(fm?.[0].length ?? 0) };
    });
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function inline(s: string): string {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
}

/** Small Markdown → HTML converter: headings, paragraphs, lists, tables, fenced code. */
export function markdownToHtml(md: string): string {
  const out: string[] = [];
  const lines = md.split('\n');
  let i = 0;
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('```')) {
      flush();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      i++;
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.+)$/);
    if (h) {
      flush();
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    } else if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      flush();
      const items: string[] = [];
      while (i < lines.length && (/^\s*[-*]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i]))) items.push(`<li>${inline(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''))}</li>`);
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    } else if (line.startsWith('|')) {
      flush();
      const rows: string[] = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        if (!/^\|[\s|:-]+\|$/.test(lines[i])) rows.push(`<tr>${lines[i].split('|').slice(1, -1).map((c) => `<td>${inline(c.trim())}</td>`).join('')}</tr>`);
        i++;
      }
      out.push(`<table>${rows.join('')}</table>`);
      continue;
    } else if (!line.trim()) {
      flush();
    } else {
      para.push(line.trim());
    }
    i++;
  }
  flush();
  return out.join('\n');
}

export interface DocsSite {
  url: string;
  pages: DocsPage[];
  requests: string[];
  close(): Promise<void>;
}

/** Serves the Hopper fixture docs on a random local port, with sitemap.xml and robots.txt. */
/** Serves `dir` (default: the Hopper docs) as a small docs site named `name`. */
export async function startDocsSite(opts: { sitemap?: boolean; disallow?: string[]; dir?: string; name?: string } = {}): Promise<DocsSite> {
  const pages = loadDocsPages(opts.dir);
  const name = esc(opts.name ?? 'Hopper');
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    requests.push(url.pathname);
    const base = `http://${req.headers.host}`;
    if (url.pathname === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(`User-agent: *\n${(opts.disallow ?? []).map((d) => `Disallow: ${d}`).join('\n')}\n${opts.sitemap === false ? '' : `Sitemap: ${base}/sitemap.xml`}\n`);
      return;
    }
    if (url.pathname === '/sitemap.xml' && opts.sitemap !== false) {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(`<?xml version="1.0"?><urlset>${pages.map((p) => `<url><loc>${base}${p.path}</loc></url>`).join('')}</urlset>`);
      return;
    }
    const pathname = url.pathname === '/' ? '/docs' : url.pathname.replace(/\/$/, '');
    const page = pages.find((p) => p.path === pathname);
    if (!page) {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<h1>Not found</h1>');
      return;
    }
    const nav = pages.map((p) => `<a href="${p.path}">${esc(p.title)}</a>`).join(' ');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>${esc(page.title)} · ${name} Docs</title></head><body><nav>${nav}</nav><main><article>${markdownToHtml(page.markdown)}</article></main><footer>© ${name}</footer></body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, pages, requests, close: () => new Promise((r) => server.close(() => r())) };
}
