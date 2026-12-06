import { ArrowDown, ArrowRight, MessagesSquare } from 'lucide-react';
import type { ReactNode } from 'react';
import { CtaLink } from './cta-link';
import { HeroFigure } from './hero-figure/hero-figure';
import { SceneryPicture, sceneryDark } from './scenery-picture';

const meadowSizes = '(max-width: 960px) 960px, 100vw';

// The painting sits behind the headline and fades out before the isometric figure, so the
// figure stands on a clean floor, as on the Graspnote landing page.
const meadowClassName = 'pointer-events-none absolute top-0 left-1/2 -z-10 h-auto w-full min-w-[960px] max-w-none -translate-x-1/2 select-none';

export function Hero({ notices }: { notices?: ReactNode }) {
  return (
    <section aria-labelledby="hero-title" className="relative isolate mx-2 mt-2 overflow-hidden rounded-[28px] bg-sky pt-28 sm:mx-3 sm:pt-36">
      <SceneryPicture name="hero-village" sizes={meadowSizes} priority className={`${meadowClassName} opacity-45 sm:opacity-70 [mask-image:linear-gradient(to_bottom,transparent,black_18%,black_55%,transparent_92%)] ${sceneryDark}`} />

      <div className="relative z-10 mx-auto flex max-w-6xl flex-col items-center px-4 pb-6 text-center sm:px-6 sm:pb-8">
        <div className="mb-8 flex w-full max-w-xl flex-col gap-3 text-left empty:hidden">{notices}</div>
        <p className="flex animate-rise items-center gap-2 text-sm font-medium text-accent">
          <MessagesSquare className="size-4" strokeWidth={1.75} aria-hidden="true" />
          For busy Discord, Telegram and Slack communities
        </p>

        {/* Type after the Graspnote (Recall) hero: medium weight, tighter tracking, 30px rising to 52px. */}
        <h1 id="hero-title" className="mt-5 max-w-5xl animate-rise text-3xl font-medium tracking-tighter text-balance text-fg [animation-delay:60ms] md:text-4xl lg:text-5xl xl:text-[3.25rem]">
          {'The 24/7 community manager that’s '}
          <span className="inline-block rounded-lg bg-accent px-[0.22em] pb-[0.06em] whitespace-nowrap text-on-accent shadow-[inset_0_-0.08em_0_rgb(0_0_0/0.18)]">always there</span>
          {' for your members.'}
        </h1>

        <p className="mt-5 max-w-2xl animate-rise text-base leading-relaxed font-medium tracking-tight text-balance text-fg-2 [animation-delay:120ms] md:text-lg">
          It answers their questions, tracks every problem they raise, and tells them when it’s resolved.
        </p>

        <div id="hero-actions" className="mt-8 flex w-full animate-rise flex-col items-stretch justify-center gap-3 [animation-delay:180ms] sm:w-auto sm:flex-row">
          <CtaLink href="/sign-in?intent=signup" className="pr-4">
            Start your 7-day free trial
            <ArrowRight className="size-4 transition-transform duration-200 ease-out group-hover/cta:translate-x-0.5 motion-reduce:transition-none" strokeWidth={2.25} aria-hidden="true" />
          </CtaLink>
          <CtaLink href="#how-it-works" variant="secondary">
            See how it works
            <ArrowDown className="size-4 text-fg-3" strokeWidth={1.75} aria-hidden="true" />
          </CtaLink>
        </div>

        <div className="mt-6 -mb-6 w-full max-w-6xl animate-rise [animation-delay:240ms] sm:mt-10 sm:-mb-24">
          <HeroFigure />
        </div>
      </div>

    </section>
  );
}
