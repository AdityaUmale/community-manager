'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { BrandMark } from '@/components/landing/brand-mark';
import { SceneryPicture } from '@/components/landing/scenery-picture';
import { SignInButtons, SignInError } from '@/components/sign-in';
import { ErrorMessage, Loading } from '@/components/states';
import { brand } from '@/lib/brand';
import type { Me, PublicConfig } from '@/lib/types';
import { useApi } from '@/lib/use-api';

/**
 * `?next=/w/…` brings the person back to the page that sent them here. Only a path on this site
 * counts: it's resolved the way the browser will (which drops tabs and treats `\` as `/`), and
 * anything that lands on another origin goes home instead.
 */
function safeNext(next: string | null): string {
  if (!next?.startsWith('/')) return '/';
  const base = 'https://here.invalid';
  const url = new URL(next, base);
  return url.origin === base ? `${url.pathname}${url.search}${url.hash}` : '/';
}

/** Where every "Start free trial" and "Sign in" on the landing page goes. */
export default function SignInPage() {
  return (
    <Suspense>
      <SignIn />
    </Suspense>
  );
}

function SignIn() {
  const me = useApi<Me>('/me');
  const signedOut = me.status === 401;
  const config = useApi<PublicConfig>(signedOut ? '/config' : null);
  const router = useRouter();
  const signedIn = Boolean(me.data);
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  // The landing page's sign-up buttons arrive with ?intent=signup; its Sign in link doesn't.
  const signup = params.get('intent') === 'signup';
  // With Google on there's one button in view; without it, one per chat platform.
  const oneButton = !config.data || Boolean(config.data.google);
  let sameWay = oneButton ? 'New here? The same button creates your account.' : 'New here? The same buttons create your account.';
  if (signup) sameWay = oneButton ? 'Already have an account? The same button signs you in.' : 'Already have an account? The same buttons sign you in.';

  useEffect(() => {
    if (signedIn) router.replace(next);
  }, [signedIn, router, next]);

  return (
    <div className="landing-type min-h-dvh bg-accent-soft/60 lg:p-3">
      <div className="mx-auto grid min-h-dvh max-w-[1800px] overflow-hidden bg-surface lg:min-h-[calc(100dvh-24px)] lg:grid-cols-[minmax(420px,0.84fr)_minmax(520px,1.16fr)] lg:rounded-2xl">
        <section className="flex min-h-dvh flex-col px-5 py-6 sm:px-10 lg:min-h-0 lg:px-12 xl:px-16">
          <header>
            <Link href="/" className="inline-flex items-center gap-2.5 rounded-lg text-fg">
              <BrandMark className="size-8" />
              <span className="text-lg font-semibold tracking-tight">{brand.productName}</span>
            </Link>
          </header>

          <main id="main" className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center py-14 sm:py-20 lg:py-10">
            <div className="mb-8">
              <h1 className="text-[34px] leading-[1.08] font-semibold tracking-[-0.035em] text-fg sm:text-[40px]">{signup ? 'Be there for every member' : 'Welcome back'}</h1>
              <p className="mt-3 max-w-[42ch] text-[15px] leading-6 text-pretty text-fg-2">
                {signup
                  ? 'Sign in, connect your Discord, Telegram or Slack, and point it at your docs. It takes about 10 minutes. Then start your 7-day free trial; it posts nothing before that.'
                  : 'Open your dashboard to see what your members asked, and what’s waiting for your OK.'}
              </p>
            </div>
            <div className="flex flex-col gap-4">
              <Suspense>
                <SignInError />
              </Suspense>
              {me.error && !signedOut && <ErrorMessage onRetry={() => void me.reload()}>{me.error}</ErrorMessage>}
              {signedOut ? <SignInButtons large config={config.data} callbackURL={next} onSignedIn={() => void me.reload()} /> : !me.error && <Loading rows={3} />}
            </div>
            <p className="mt-6 text-center text-sm text-balance text-fg-3">{sameWay}</p>
          </main>

          <footer className="flex flex-wrap items-center justify-between gap-3 text-xs text-fg-3">
            <span>© {new Date().getFullYear()} {brand.productName}</span>
            <div className="flex items-center gap-5">
              <Link className="transition-colors hover:text-fg" href="/privacy">
                Privacy
              </Link>
              <Link className="transition-colors hover:text-fg" href="/terms">
                Terms
              </Link>
            </div>
          </footer>
        </section>

        {/* After the Graspnote sign-in page's art card. Our paintings are wide with pale skies, so the
            painting sits at the bottom and the caption reads in ink in its sky. */}
        <aside className="relative m-2 hidden overflow-hidden rounded-xl bg-sky lg:block">
          <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-accent-soft/80 via-sky to-sky" />
          <SceneryPicture
            name="footer-town"
            sizes="(min-width: 1024px) 120vw, 0px"
            className="pointer-events-none absolute bottom-0 left-1/2 h-[62%] w-auto max-w-none -translate-x-[46%] object-cover select-none [mask-image:linear-gradient(to_bottom,transparent,black_45%)] dark:opacity-60 dark:brightness-[0.6] dark:saturate-[0.8]"
          />
          <div className="absolute top-9 right-9 left-9 max-w-[420px]">
            <p className="text-[clamp(1.5rem,2.2vw,2rem)] leading-[1.15] font-semibold tracking-[-0.02em] text-balance text-fg">The 24/7 community manager that’s always there for your members.</p>
            <p className="mt-2 text-[15px] leading-relaxed text-pretty text-fg-2">It answers their questions, tracks every problem they raise, and tells them when it’s resolved.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
