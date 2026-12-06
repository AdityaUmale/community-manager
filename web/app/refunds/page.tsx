import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage } from '@/components/legal-page';
import { brand } from '@/lib/brand';

export const metadata: Metadata = { title: 'Refunds and cancelling' };

export default function RefundsPage() {
  return (
    <LegalPage title="Refunds and cancelling" updated="November 18, 2026">
      <p>
        {brand.productName} is sold as a monthly or yearly subscription through Dodo Payments, our merchant of record. Questions about a charge:{' '}
        <a className="underline" href={`mailto:${brand.contactEmail}`}>
          {brand.contactEmail}
        </a>
        .
      </p>

      <h2>The free trial</h2>
      <p>Your first plan starts with a 7-day free trial. We email you two days before it ends. Cancel before the trial ends and you&apos;re never charged.</p>

      <h2>Cancelling</h2>
      <p>
        Cancel any time in the dashboard: Settings, Billing, Manage payment. You keep your plan until the end of the month or year you already paid for, and you aren&apos;t charged again. After that the bot stops reading and answering; your knowledge stays until you delete it or remove the bot.
      </p>

      <h2>Refunds</h2>
      <ul>
        <li>We don&apos;t refund the unused part of a month or year after you cancel, since the plan keeps working until its end.</li>
        <li>If you were charged after forgetting to cancel a trial, or charged twice, or the service didn&apos;t work for you because of a fault on our side, email us within 14 days of the charge and we&apos;ll refund it in full.</li>
        <li>Refunds go back to the card you paid with, through Dodo Payments, usually within 5 to 10 business days.</li>
        <li>Nothing here limits refunds the law in your country gives you.</li>
      </ul>

      <h2>Changing plans</h2>
      <p>
        Moving up starts at once, and you pay the difference for the rest of the period. Moving down starts at your next charge. During the trial, changing plans keeps the trial running. See also our <Link className="underline" href="/terms">terms</Link>.
      </p>
    </LegalPage>
  );
}
