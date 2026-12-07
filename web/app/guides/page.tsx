import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage } from '@/components/legal-page';
import { guides } from './guides';

export const metadata: Metadata = {
  title: 'Guides',
  description: 'Plain how-to guides for running support in a Discord, Slack or Telegram community.',
  alternates: { canonical: '/guides' },
};

/** `/guides`: every guide, plain server-rendered text. */
export default function GuidesPage() {
  return (
    <LegalPage title="Guides" updated={guides[0].updated}>
      <p>How-to guides for keeping a Discord, Slack or Telegram community answered, and its bug reports tracked.</p>
      {guides.map((guide) => (
        <section key={guide.slug} className="flex flex-col gap-1">
          <h2>
            <Link href={`/guides/${guide.slug}`}>{guide.title}</Link>
          </h2>
          <p>{guide.description}</p>
        </section>
      ))}
    </LegalPage>
  );
}
