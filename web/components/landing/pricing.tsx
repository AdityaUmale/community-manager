import { Check } from 'lucide-react';
import { brand } from '@/lib/brand';
import { cn } from '@/lib/utils';
import { SectionFrame } from './section-frame';
import { SectionScenery } from './stage-backdrop';

export type Tier = {
  name: string;
  description: string;
  price: string;
  cadence?: string;
  cta: { label: string; href: string };
  featuresLead?: string;
  features: string[];
  featured?: boolean;
};

/** The plans, shown here and on /pricing, and given to search engines as offers. */
export const tiers: Tier[] = [
  {
    name: 'Team',
    description: 'For one busy community your team can’t keep up with.',
    price: '$49',
    cadence: 'per month',
    cta: { label: 'Start 7-day trial', href: '/sign-in?intent=signup' },
    features: ['One Discord, Slack or Telegram community', '2,000 answers a month', 'Answers from your docs, with a link to the page', 'Bug reports and requests filed in your issue tracker', '“It’s fixed” replies to everyone who reported it', 'Your team on one dashboard'],
    featured: true,
  },
  {
    name: 'Growth',
    description: 'For a business with its community on more than one app.',
    price: '$99',
    cadence: 'per month',
    cta: { label: 'Start 7-day trial', href: '/sign-in?intent=signup' },
    featuresLead: 'Everything in Team +',
    features: ['Up to 3 communities: Discord, Slack and Telegram together', '5,000 answers a month'],
  },
  {
    name: 'Scale',
    description: 'For more than Growth holds.',
    price: 'Custom',
    cta: { label: 'Talk to us', href: `mailto:${brand.contactEmail}` },
    featuresLead: 'Everything in Growth +',
    features: ['More communities', 'More answers a month', 'Priority support from the founder'],
  },
];

/** Recall's popular card: white, lifted on a five-step shadow with a hairline ring. */
const liftedShadow =
  'shadow-[0_61px_24px_-10px_rgb(0_0_0/0.01),0_34px_20px_-8px_rgb(0_0_0/0.05),0_15px_15px_-6px_rgb(0_0_0/0.09),0_4px_8px_-2px_rgb(0_0_0/0.1),0_0_0_1px_rgb(0_0_0/0.08)]';

/** Recall's dark pill button for the plans that aren't featured. */
const darkButton =
  'bg-fg text-bg shadow-[inset_0_1px_2px_rgb(255_255_255/0.16),0_3px_3px_-1.5px_rgb(16_24_40/0.24),0_1px_1px_-0.5px_rgb(16_24_40/0.2)] hover:bg-fg/85';

/**
 * A plan, after Recall's pricing cards: name and price, the button, a line, then what's included.
 * Its four rows sit on the list's subgrid, so the buttons and lines align across cards.
 */
function TierCard({ tier }: { tier: Tier }) {
  const headingId = `tier-${tier.name.toLowerCase()}`;

  return (
    <li
      aria-labelledby={headingId}
      className={cn('row-span-4 grid grid-rows-subgrid gap-0 rounded-xl', tier.featured ? cn('bg-surface ring-1 ring-border', liftedShadow) : 'border border-border bg-surface-2/70')}
    >
      <div className="flex flex-col gap-4 p-5">
        <h3 id={headingId} className="flex min-h-6 items-center gap-2 text-sm text-fg">
          {tier.name}
          {tier.featured && (
            <span className="inline-flex h-6 items-center rounded-full bg-gradient-to-b from-accent/55 to-accent px-2 text-sm text-on-accent shadow-[0_6px_6px_-3px_rgb(0_0_0/0.08),0_3px_3px_-1.5px_rgb(0_0_0/0.08),0_1px_1px_-0.5px_rgb(0_0_0/0.08),inset_0_0_0_1px_rgb(255_255_255/0.12),inset_0_1px_0_rgb(255_255_255/0.12)]">
              Most teams
            </span>
          )}
        </h3>
        <p className="mt-2 flex items-baseline">
          <span className="text-4xl font-semibold text-fg">{tier.price}</span>
          {tier.cadence && <span className="ml-2 text-fg-3">{tier.cadence}</span>}
        </p>
        <p className="mt-2 text-sm text-fg-2">{tier.description}</p>
      </div>

      <div className="px-5 pb-5">
        <a
          href={tier.cta.href}
          className={cn(
            'flex h-10 w-full items-center justify-center rounded-xl px-4 text-sm font-medium tracking-wide whitespace-nowrap',
            tier.featured ? 'tactile' : cn('transition-[background-color,filter,scale] duration-150 ease-out active:scale-[0.97]', darkButton),
          )}
        >
          {tier.cta.label}
        </a>
      </div>

      <hr className="border-border" />

      <div className="p-5">
        {tier.featuresLead && <p className="mb-4 text-sm text-fg">{tier.featuresLead}</p>}
        <ul className="flex flex-col gap-3">
          {tier.features.map((feature) => (
            <li key={feature} className="flex items-start gap-2 text-sm text-fg">
              <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full border', tier.featured ? 'border-border bg-surface-3' : 'border-fg/20')}>
                <Check className="size-3 text-fg" strokeWidth={1.5} aria-hidden="true" />
              </span>
              {feature}
            </li>
          ))}
        </ul>
      </div>
    </li>
  );
}

export function Pricing() {
  return (
    <SectionFrame
      id="pricing"
      tightBottom
      title={
        <>
          <span className="block text-fg-3">Try it free for 7 days.</span>
          <span className="block">Then from $49 a month.</span>
        </>
      }
      description="Keeping one paying customer can cover the month. Every plan answers from your docs and files bug reports in your issue tracker."
      scenery={<SectionScenery scene="balloons" className="top-6 h-80 object-top [mask-image:linear-gradient(to_bottom,transparent,black_12%,black_80%,transparent)] sm:top-10 sm:h-auto" />}
    >
      <div className="px-4 py-12 sm:px-6 md:py-16">
        <ul className="mx-auto grid max-w-5xl gap-4 lg:grid-cols-3 lg:grid-rows-[auto_auto_auto_1fr]">
          {tiers.map((tier) => (
            <TierCard key={tier.name} tier={tier} />
          ))}
        </ul>
        <p className="mt-6 text-center text-xs text-fg-3">
          Card required for the trial; cancel before day 7 and you pay nothing. Yearly plans get 2 months free ($490 and $990). Prices in USD. Payments by Dodo Payments.{' '}
          <a href="/refunds" className="underline underline-offset-2 hover:text-fg">Refunds and cancelling</a>
        </p>
      </div>
    </SectionFrame>
  );
}
