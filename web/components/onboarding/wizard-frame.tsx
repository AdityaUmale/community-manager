'use client';

import Link from 'next/link';
import { useEffect, type ReactNode } from 'react';
import { BrandMark } from '@/components/landing/brand-mark';
import { Button } from '@/components/ui/button';
import { track } from '@/lib/analytics';
import { brand } from '@/lib/brand';
import { cn } from '@/lib/utils';

/** The onboarding steps, in order: the frame's progress bar and "Step 2 of 5". */
export const WIZARD_STEPS = ['Your product', 'Your community', 'Channels', 'Docs'] as const;

/**
 * Onboarding's full-screen frame, after Linear's and Vercel's: no sidebar, one question per screen
 * in a narrow column, a progress bar of the four steps, and Back and Continue at the foot, with
 * "Skip for now" on the optional ones.
 */
export function WizardFrame({
  step,
  title,
  description,
  children,
  onBack,
  onNext,
  nextLabel = 'Continue',
  nextDisabled = false,
  nextLoading = false,
  onSkip,
  hint,
  exit,
  steps = WIZARD_STEPS,
}: {
  /** 0-based index into WIZARD_STEPS; null for the closing screen. */
  step: number | null;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  onBack?: () => void;
  onNext?: () => void;
  nextLabel?: string;
  nextDisabled?: boolean;
  nextLoading?: boolean;
  onSkip?: () => void;
  /** A line beside the buttons: why Continue is waiting, or what Skip means. */
  hint?: ReactNode;
  /** A way out to the dashboard, once there's one to go to. */
  exit?: string;
  /** The steps in the progress bar; the wizard adds "Plan" when billing is on. */
  steps?: readonly string[];
}) {
  // Which onboarding step people reach, to see where setup stalls.
  useEffect(() => {
    track('onboarding_step_viewed', { step: step === null ? 'done' : steps[step] });
  }, [step, steps]);
  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 px-4 sm:px-8">
        <span className="flex items-center gap-2.5">
          <BrandMark className="size-7" />
          <span className="text-sm font-semibold text-fg">{brand.productName}</span>
        </span>
        {exit && (
          <Link href={exit} className="press rounded-md px-2 py-1 text-sm font-medium text-fg-3 hover:bg-surface-2 hover:text-fg">
            Go to dashboard
          </Link>
        )}
      </header>

      <main id="main" className="mx-auto flex w-full max-w-[600px] flex-1 flex-col px-4 pt-6 pb-10 sm:pt-10">
        {step !== null && (
          <div className="mb-8 flex flex-col gap-2.5">
            <ol aria-label="Setup steps" className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
              {steps.map((name, i) => (
                <li key={name} aria-current={i === step ? 'step' : undefined} className={cn('h-1 rounded-full transition-colors duration-300', i <= step ? 'bg-accent' : 'bg-border-strong')}>
                  <span className="sr-only">
                    {name}
                    {i < step ? ' (done)' : ''}
                  </span>
                </li>
              ))}
            </ol>
            <p className="text-xs font-medium text-fg-3">
              Step {step + 1} of {steps.length} · {steps[step]}
            </p>
          </div>
        )}
        <div key={step ?? 'done'} className="enter flex flex-col gap-2">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] text-balance text-fg">{title}</h1>
          {description && <p className="text-[15px] leading-relaxed text-pretty text-fg-3">{description}</p>}
        </div>
        <div className="mt-8 flex flex-col gap-4">{children}</div>
      </main>

      {(onBack || onNext || onSkip) && (
        <footer className="sticky bottom-0 border-t border-border bg-bg/90 backdrop-blur">
          <div className="mx-auto flex w-full max-w-[600px] flex-wrap items-center gap-3 px-4 py-3">
            {onBack ? (
              <Button variant="ghost" onClick={onBack}>
                Back
              </Button>
            ) : (
              <span />
            )}
            {hint && <span className="min-w-0 flex-1 text-right text-xs text-fg-3 max-sm:order-last max-sm:basis-full max-sm:text-left">{hint}</span>}
            <span className={cn('flex items-center gap-2', !hint && 'ml-auto')}>
              {onSkip && (
                <Button variant="ghost" onClick={onSkip}>
                  Skip for now
                </Button>
              )}
              {onNext && (
                <Button onClick={onNext} disabled={nextDisabled} loading={nextLoading}>
                  {nextLabel}
                </Button>
              )}
            </span>
          </div>
        </footer>
      )}
    </div>
  );
}
