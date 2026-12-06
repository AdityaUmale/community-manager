import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { brand } from '@/lib/brand';

/** Shared frame for the privacy policy and terms: plain text, readable on a phone. */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto flex max-w-[72ch] flex-col gap-4 px-4 py-10 text-sm leading-6 text-fg-2 outline-none sm:px-6 [&_a]:text-accent [&_a]:hover:underline [&_h2]:pt-6 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-fg [&_li]:ml-5 [&_li]:list-disc [&_li]:marker:text-fg-4 [&_strong]:font-semibold [&_strong]:text-fg [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-2"
    >
      <Link className="inline-flex items-center gap-1.5 self-start text-fg-3! hover:text-fg! hover:no-underline!" href="/">
        <ArrowLeft className="size-4" /> {brand.productName}
      </Link>
      <div className="flex flex-col gap-1 pt-2">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] text-fg">{title}</h1>
        <p className="text-fg-3">Last updated {updated}</p>
      </div>
      {children}
    </main>
  );
}
