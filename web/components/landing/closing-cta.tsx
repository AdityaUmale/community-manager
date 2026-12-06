import { ArrowRight } from 'lucide-react';
import { CtaLink } from './cta-link';

/** The last ask, above the footer. */
export function ClosingCta() {
  return (
    <section aria-labelledby="closing-title" className="px-4 pt-6 pb-24 sm:px-6 sm:pb-32">
      <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
        <h2 id="closing-title" className="text-3xl font-medium tracking-tighter text-balance text-fg md:text-4xl">
          Be there for every member, starting today.
        </h2>
        <CtaLink href="/sign-in?intent=signup" className="mt-8 pr-4">
          Start your 7-day free trial
          <ArrowRight className="size-4 transition-transform duration-200 ease-out group-hover/cta:translate-x-0.5 motion-reduce:transition-none" strokeWidth={2.25} aria-hidden="true" />
        </CtaLink>
      </div>
    </section>
  );
}
