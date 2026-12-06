import { limits } from '../../config/limits';
import { logger } from '../../config/logger';
import type { Fetcher } from '../../ports';
import { extractHtml, type ExtractedPage } from './extract';

export interface CrawledPage extends ExtractedPage {
  url: string;
}

function normalize(raw: string): string | null {
  try {
    const u = new URL(raw);
    u.hash = '';
    u.search = '';
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.slice(0, -1);
    return u.toString();
  } catch {
    return null;
  }
}

function parseRobots(text: string): { disallow: string[]; sitemaps: string[] } {
  const disallow: string[] = [];
  const sitemaps: string[] = [];
  let applies = false;
  for (const raw of text.split('\n')) {
    const line = raw.split('#')[0].trim();
    const [key, ...rest] = line.split(':');
    const value = rest.join(':').trim();
    const k = key?.toLowerCase();
    if (k === 'user-agent') applies = value === '*';
    else if (k === 'disallow' && applies && value) disallow.push(value);
    else if (k === 'sitemap' && value) sitemaps.push(value);
  }
  return { disallow, sitemaps };
}

const SKIP_EXT = /\.(png|jpe?g|gif|svg|webp|ico|pdf|zip|gz|mp4|mp3|css|js|json|xml|txt|woff2?)$/i;

/** Sitemap first, else same-origin BFS; respects robots.txt and the page cap (Phase 2). */
export async function crawlSite(fetcher: Fetcher, rootUrl: string, maxPages: number = limits.crawlMaxPages): Promise<CrawledPage[]> {
  const root = new URL(rootUrl);
  const origin = root.origin;
  let robots = { disallow: [] as string[], sitemaps: [] as string[] };
  try {
    const res = await fetcher(`${origin}/robots.txt`);
    if (res.ok) robots = parseRobots(await res.text());
  } catch {
    /* no robots */
  }
  const allowed = (url: string) => {
    const u = new URL(url);
    return u.origin === origin && !SKIP_EXT.test(u.pathname) && !robots.disallow.some((d) => u.pathname.startsWith(d));
  };

  const queue: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const n = normalize(raw);
    if (n && !seen.has(n) && allowed(n)) {
      seen.add(n);
      queue.push(n);
    }
  };

  const sitemapUrls = robots.sitemaps.length ? robots.sitemaps : [`${origin}/sitemap.xml`];
  for (const sm of sitemapUrls) {
    try {
      const res = await fetcher(sm);
      if (!res.ok) continue;
      for (const m of (await res.text()).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) push(m[1]);
    } catch {
      /* fall back to BFS */
    }
  }
  const fromSitemap = queue.length > 0;
  if (!fromSitemap) push(rootUrl);

  const pages: CrawledPage[] = [];
  while (queue.length && pages.length < maxPages) {
    const batch = queue.splice(0, limits.crawlConcurrency);
    const results = await Promise.all(
      batch.map(async (url) => {
        try {
          const res = await fetcher(url, { headers: { 'user-agent': 'cm-docs-crawler/1.0' } });
          if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null;
          return { url, ...extractHtml(await res.text(), url) };
        } catch (err) {
          logger.debug({ url, err: String(err) }, 'crawl fetch failed');
          return null;
        }
      }),
    );
    for (const page of results) {
      if (!page || pages.length >= maxPages) continue;
      if (page.text.trim().length >= 40) pages.push(page);
      if (!fromSitemap) page.links.forEach(push);
    }
  }
  return pages;
}
