import type { MetadataRoute } from 'next';
import { site } from '@/lib/site';

/** The public pages. Add each new guide here. */
export default function sitemap(): MetadataRoute.Sitemap {
  return ['', '/pricing', '/privacy', '/terms', '/refunds'].map((path) => ({ url: `${site.url}${path}` }));
}
