import type { Metadata } from 'next';
import { pricingQuestions } from '@/components/landing/faq';
import { tiers } from '@/components/landing/pricing';
import { StructuredData } from '@/components/landing/structured-data';
import { LegalPage } from '@/components/legal-page';

const [team, growth] = tiers;
const summary = `Folktender is ${team.price} a month for one community and ${growth.price} a month for up to 3, after a 7-day free trial.`;

export const metadata: Metadata = {
  title: 'Pricing',
  description: `${summary} See what each plan includes.`,
  alternates: { canonical: '/pricing' },
};

/** `/pricing`: the plans as plain text, answer first, so search engines and AI answers can quote the price. */
export default function PricingPage() {
  return (
    <LegalPage title="Folktender pricing" updated="December 4, 2026">
      <StructuredData />
      <p>{summary} Every plan answers your members from your docs and files bug reports in your issue tracker.</p>
      {tiers.map((tier) => (
        <section key={tier.name} className="flex flex-col gap-2">
          <h2>
            {tier.name}: {tier.price}
            {tier.cadence && ` ${tier.cadence}`}
          </h2>
          <p>{tier.description}</p>
          {tier.featuresLead && <p>{tier.featuresLead}</p>}
          <ul>
            {tier.features.map((feature) => (
              <li key={feature}>{feature}</li>
            ))}
          </ul>
          <p>
            <a href={tier.cta.href}>{tier.cta.label}</a>
          </p>
        </section>
      ))}
      <h2>Questions about pricing</h2>
      {pricingQuestions.map(({ question, answer }) => (
        <section key={question} className="flex flex-col gap-1">
          <h3 className="font-semibold text-fg">{question}</h3>
          <p>{answer}</p>
        </section>
      ))}
    </LegalPage>
  );
}
