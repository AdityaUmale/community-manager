import { brand } from '@/lib/brand';
import { BrandMark } from './brand-mark';
import { SceneryPicture, sceneryDark } from './scenery-picture';

const columns = [
  {
    title: 'Product',
    links: [
      { label: 'How it works', href: '#how-it-works' },
      { label: 'Dashboard', href: '#dashboard' },
      { label: 'Pricing', href: '#pricing' },
      { label: 'FAQ', href: '#faq' },
      { label: 'Source code', href: brand.sourceUrl },
      { label: 'Discord', href: brand.communityUrl },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'Plans and prices', href: '/pricing' },
      { label: 'Guides', href: '/guides' },
      { label: 'Privacy', href: '/privacy' },
      { label: 'Terms', href: '/terms' },
      { label: 'Refunds', href: '/refunds' },
      { label: 'Contact', href: `mailto:${brand.contactEmail}` },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="relative isolate mx-2 mb-2 overflow-hidden rounded-b-[28px] bg-bg sm:mx-3 sm:mb-3">
      <div className="mx-auto flex max-w-6xl flex-col px-6 pt-8 sm:px-10 sm:pt-10">
        <div className="grid gap-12 md:grid-cols-[1.2fr_2fr] md:gap-16">
          <div className="flex flex-col">
            <a href="#main" className="flex items-center gap-2.5 self-start text-fg">
              <BrandMark />
              <span className="text-xl font-semibold">{brand.productName}</span>
            </a>
            <p className="mt-5 max-w-[34ch] font-medium tracking-tight text-pretty text-fg-2">
              The 24/7 community manager that’s always there for your members.
            </p>
          </div>

          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-10">
            {columns.map((column) => (
              <div key={column.title} className="flex flex-col">
                <p className="text-sm font-semibold text-fg">{column.title}</p>
                <ul className="mt-2 flex flex-col">
                  {column.links.map((link) => (
                    <li key={link.label}>
                      <a href={link.href} className="inline-flex min-h-11 items-center text-[15px]/snug text-fg-3 transition-colors duration-150 hover:text-fg">
                        {link.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
      </div>

      <SceneryPicture
        name="footer-town"
        className={`pointer-events-none relative -z-10 -mt-24 block h-72 w-full object-cover object-[35%_100%] select-none [mask-image:linear-gradient(to_bottom,transparent,black_40%)] sm:-mt-[15%] sm:h-auto ${sceneryDark}`}
      />
    </footer>
  );
}
