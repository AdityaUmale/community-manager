import type { MetadataRoute } from 'next';
import { guides } from './guides/guides';
import { site } from '@/lib/site';

/** The public pages. Guides come from the list in app/guides/guides.ts. */
export default function sitemap(): MetadataRoute.Sitemap {
  const pages = ['', '/pricing', '/privacy', '/terms', '/refunds', '/guides', ...guides.map((guide) => `/guides/${guide.slug}`)];
  return pages.map((path) => ({ url: `${site.url}${path}` }));
}
