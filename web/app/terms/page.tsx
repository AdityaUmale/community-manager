import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage } from '@/components/legal-page';
import { brand } from '@/lib/brand';

export const metadata: Metadata = { title: 'Terms of use' };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of use" updated="November 18, 2026">
      <p>
        These terms are an agreement between you and Aditya Umale, an individual based in India (“we”), who runs {brand.productName}. By signing in or adding the bot to a server, you agree to them. Questions:{' '}
        <a className="underline" href={`mailto:${brand.contactEmail}`}>
          {brand.contactEmail}
        </a>
        .
      </p>

      <h2>The service</h2>
      <p>
        {brand.productName} is a Discord, Telegram and Slack bot and dashboard that answers your community&apos;s questions from your docs and your team&apos;s messages, and turns bug reports and requests into issues in your tracker (Linear, GitHub, Jira, GitLab, Asana or ClickUp). It&apos;s an early product: features may change, and we may pause or end it. If we end it, we&apos;ll tell you in advance where we can.
      </p>

      <h2>Plans, trial and payment</h2>
      <ul>
        <li>The service is paid. The plans and prices are on our home page. Each plan includes a number of communities and of answers (replies the bot posts) a month.</li>
        <li>Your first plan starts with a 7-day free trial, one per person. You add a card when you start it. If you don&apos;t cancel before the trial ends, the card is charged for the plan you picked, and then again every month or year until you cancel.</li>
        <li>When a month&apos;s answers are used up, the bot pauses until the next month starts, or until you move to a bigger plan. If a payment fails, the bot pauses until it goes through.</li>
        <li>
          Payments are handled by Dodo Payments, our reseller and merchant of record: you buy the subscription from Dodo Payments, which charges your card, adds any sales tax or VAT, and sends your invoices. Their terms apply to the payment. We never see your card details.
        </li>
        <li>
          You can cancel any time from Settings, Billing. The plan runs to the end of the period you paid for, and then the bot stops. See <Link className="underline" href="/refunds">refunds and cancelling</Link>.
        </li>
        <li>We may change prices. A new price applies from your next billing period, and we&apos;ll email you at least 30 days before.</li>
      </ul>

      <h2>Your responsibilities</h2>
      <ul>
        <li>Add the bot only to servers, groups and workspaces you manage, and follow the terms and guidelines of Discord, Telegram and Slack.</li>
        <li>Tell your community that the bot reads the channels you pick (see our <Link className="underline" href="/privacy">privacy policy</Link>).</li>
        <li>Give the bot only docs and content you have the right to share, and no passwords, keys or other secrets.</li>
        <li>Don&apos;t use the service to spam, harass, deceive, or break the law, or try to break or overload it.</li>
      </ul>

      <h2>AI answers</h2>
      <p>
        The bot writes answers with AI. It only answers when your docs or your team&apos;s facts cover the question, and it marks every reply as automated, but it can still be wrong. You are responsible for your docs, for what you approve, and for the issues the bot files in your tracker (you can turn automatic filing off in Settings). Check the Answers page and correct anything wrong; the bot learns the correction.
      </p>

      <h2>Your content</h2>
      <p>
        You keep all rights to your docs, your community&apos;s messages and everything the bot makes for your server. You let us store and process them only to run the service for you, as the privacy policy describes. You can delete them at any time with Delete all data.
      </p>

      <h2>No warranty</h2>
      <p>
        The service is provided “as is”, without warranties of any kind. To the extent the law allows, we aren&apos;t liable for indirect or consequential losses, or for anything the bot posts that you or your team approved or could have corrected. Our total liability is limited to what you paid us in the 12 months before the claim.
      </p>

      <h2>Ending</h2>
      <p>You can stop at any time by cancelling your plan and removing the bot from your server. We may suspend access that breaks these terms.</p>

      <h2>Law</h2>
      <p>These terms are governed by the laws of India. If a dispute can&apos;t be settled by email, the courts of India have jurisdiction.</p>

      <h2>Changes</h2>
      <p>We may update these terms. We&apos;ll change the date above and tell server owners in the dashboard before a significant change takes effect.</p>
    </LegalPage>
  );
}
