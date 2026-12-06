import type { MetadataRoute } from 'next';
import { site } from '@/lib/site';

/** Search engines and AI search crawlers may read the public pages; the signed-in app stays out. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/w/', '/setup/', '/start', '/invite/', '/sign-in'] },
    sitemap: `${site.url}/sitemap.xml`,
  };
}
