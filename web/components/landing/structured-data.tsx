import { brand } from '@/lib/brand';
import { site } from '@/lib/site';
import { tiers } from './pricing';

/** Who makes Folktender and what it costs, as schema.org data for search engines. Prices come from the pricing cards. */
export function StructuredData() {
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': `${site.url}/#organization`, name: brand.productName, url: site.url, logo: `${site.url}/brand/avatar.png` },
      {
        '@type': 'SoftwareApplication',
        name: brand.productName,
        url: site.url,
        description: site.description,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        publisher: { '@id': `${site.url}/#organization` },
        offers: tiers
          .filter((tier) => tier.price.startsWith('$'))
          .map((tier) => ({ '@type': 'Offer', name: tier.name, price: tier.price.slice(1), priceCurrency: 'USD', url: `${site.url}/pricing` })),
      },
    ],
  };
  // `<` is escaped so no text in the data can close the script tag.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />;
}
