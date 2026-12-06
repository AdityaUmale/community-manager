'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Check, FileText, Globe, Layers, Reply, TextQuote } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BrandLogo } from './brand-logo';
import { BrandMark } from './brand-mark';
import { Avatar, BotAvatar } from './landing-parts';

/*
 * The four "How it works" demos, after Recall's bento animations: each one plays its steps in a
 * loop while at least half of it is on screen. Off screen, before hydration and under reduced
 * motion, each shows its last step, the finished state.
 */

/**
 * Steps in ms: how long each step stays before the next. The last is the hold before it starts over.
 * `round` counts the times it has started over, for a demo that alternates what it shows.
 */
function useLoop(steps: readonly number[]) {
  const ref = useRef<HTMLDivElement>(null);
  const last = steps.length - 1;
  const [running, setRunning] = useState(false);
  const [{ step, round }, setPlace] = useState({ step: last, round: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const observer = new IntersectionObserver(([entry]) => setRunning(entry.isIntersecting && !reduce.matches), { threshold: 0.45 });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!running) return;
    const id = window.setTimeout(() => setPlace((p) => (p.step === last ? { step: 0, round: p.round + 1 } : { step: p.step + 1, round: p.round })), steps[step]);
    return () => window.clearTimeout(id);
  }, [running, step, steps, last]);

  return running ? { ref, step, round } : { ref, step: last, round: 0 };
}

/** Shown or hidden by a step: fades and rises 6px, interruptible because it's a transition. */
const move = 'transition-[opacity,translate,scale] duration-300 ease-(--ease-out)';

function shown(on: boolean, off = 'translate-y-1.5 opacity-0') {
  return cn(move, on ? 'translate-y-0 opacity-100' : off);
}

/** The pill in a demo's header that says what's happening; a new label rises in. */
function StepPill({ done, children }: { done: boolean; children: string }) {
  return (
    <span
      key={children}
      className={cn(
        'rise-in inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium whitespace-nowrap',
        done ? 'bg-success-soft text-success' : 'bg-accent-soft text-accent',
      )}
    >
      {done && <Check className="size-3" strokeWidth={2.5} aria-hidden="true" />}
      {children}
    </span>
  );
}

/** Which step a demo is on, as Recall's dashes: past ones full, the current one wider. */
function StepDashes({ count, step }: { count: number; step: number }) {
  return (
    <div className="mt-4 flex items-center justify-center gap-1.5" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className={cn('h-1 rounded-full bg-accent transition-[width,opacity] duration-300 ease-(--ease-out)', i === step ? 'w-7' : 'w-4', i <= step ? 'opacity-100' : 'opacity-20')}
        />
      ))}
    </div>
  );
}

function DemoHeader({ icon, title, meta, pill }: { icon: ReactNode; title: string; meta: ReactNode; pill: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-fg">{icon}</span>
        <div className="min-w-0">
          <p className="truncate text-[13px] leading-tight font-semibold text-fg">{title}</p>
          <p className="truncate text-[11px] text-fg-3">{meta}</p>
        </div>
      </div>
      {pill}
    </div>
  );
}

function Fade({ edge }: { edge: 'top' | 'bottom' }) {
  return (
    <div
      aria-hidden="true"
      className={cn('pointer-events-none absolute inset-x-0 z-20 h-20 from-bg to-transparent', edge === 'top' ? 'top-0 bg-gradient-to-b' : 'bottom-0 bg-gradient-to-t')}
    />
  );
}

function InitialAvatar({ letter, className = 'size-8' }: { letter: string; className?: string }) {
  return <span className={cn('flex shrink-0 items-center justify-center rounded-full bg-warning-soft text-xs font-semibold text-warning ring-1 ring-border', className)}>{letter}</span>;
}

/* 1. Connect: what it reads and where it listens, orbiting the bot (Recall's orbiting sources). */

type Orbiter = { label: string; icon: ReactNode };

const rings: { radius: number; duration: number; reverse?: boolean; items: Orbiter[] }[] = [
  {
    radius: 96,
    duration: 36,
    reverse: true,
    items: [
      { label: 'Docs site', icon: <Globe className="size-5 text-accent" strokeWidth={1.75} /> },
      { label: 'PDF', icon: <FileText className="size-5 text-danger" strokeWidth={1.75} /> },
      { label: 'Notes', icon: <TextQuote className="size-5 text-fg-2" strokeWidth={1.75} /> },
    ],
  },
  {
    radius: 168,
    duration: 56,
    items: [
      { label: 'Discord', icon: <BrandLogo brand="discord" className="size-5" /> },
      { label: 'Telegram', icon: <BrandLogo brand="telegram" className="size-5" /> },
      { label: 'Slack', icon: <BrandLogo brand="slack" className="size-5" /> },
    ],
  },
  {
    radius: 240,
    duration: 72,
    reverse: true,
    items: [
      { label: 'Linear', icon: <BrandLogo brand="linear" className="size-5" /> },
      { label: 'GitHub', icon: <BrandLogo brand="github" className="size-5" /> },
    ],
  },
];

export function ConnectDemo() {
  return (
    <div className="relative size-full overflow-hidden">
      <Fade edge="top" />
      <Fade edge="bottom" />
      {/* The center of every ring: a zero-size point the rings and badges are placed around. */}
      <div className="absolute top-[64%] left-1/2 size-0 scale-[0.82] sm:scale-100">
        {rings.map((ring) => (
          <div
            key={ring.radius}
            className="absolute rounded-full border border-border bg-gradient-to-b from-fg/[0.035] via-transparent to-transparent"
            style={{ width: ring.radius * 2, height: ring.radius * 2, left: -ring.radius, top: -ring.radius }}
          />
        ))}
        {rings.flatMap((ring) =>
          ring.items.map((item, i) => (
            <span
              key={item.label}
              className={cn(
                'orbit z-10 flex size-[60px] flex-col items-center justify-center gap-1 rounded-2xl border border-border bg-surface shadow-[0_10px_30px_-18px_rgb(29_28_26/0.4)]',
                ring.reverse && '[animation-direction:reverse]',
              )}
              style={{ '--orbit-radius': `${ring.radius}px`, '--orbit-angle': `${(360 / ring.items.length) * i + ring.radius}deg`, '--orbit-duration': `${ring.duration}s` } as CSSProperties}
            >
              {item.icon}
              <span className="text-[10px] leading-none font-medium text-fg-3">{item.label}</span>
            </span>
          )),
        )}
        <BrandMark ringing className="absolute -top-7 -left-7 z-10 size-14" />
      </div>
    </div>
  );
}

/* 2. Answer: a member asks, the bot types, then answers with the page it used (Recall's chat). */

const ANSWER_STEPS = [500, 900, 1300, 1200, 3200] as const;

export function AnswerDemo() {
  const { ref, step } = useLoop(ANSWER_STEPS);
  const answered = step >= 3;

  return (
    <div ref={ref} className="relative flex size-full items-center justify-center overflow-hidden px-6 py-8">
      <Fade edge="bottom" />
      <div className={cn('flex w-full max-w-md flex-col gap-3', move)} style={{ translate: answered ? '0 -28px' : '0 0' }}>
        <div className={cn('flex items-center gap-1.5 text-xs font-medium text-fg-3', shown(step >= 1, 'opacity-0'))}>
          <BrandLogo brand="discord" className="size-3.5" />
          #help
        </div>
        <div className={cn('flex items-end justify-end gap-2.5', shown(step >= 1, 'translate-x-5 opacity-0'))}>
          <p className="max-w-[17rem] rounded-2xl rounded-br-sm bg-fg px-4 py-3 text-[13px] leading-relaxed text-bg shadow-[0_0_10px_rgb(0_0_0/0.05)]">
            How do I rotate my API key? The old one leaked in a screenshot.
          </p>
          <Avatar src="/images/avatar-maya.webp" />
        </div>
        <div className="flex items-start gap-2.5">
          <BotAvatar className={shown(step >= 2, 'opacity-0')} />
          <div className="relative min-h-12 flex-1">
            {/* The typing dots and the answer share one spot; one fades out as the other comes in. */}
            <span className={cn('absolute top-0 left-0 inline-flex gap-1 rounded-2xl border border-border bg-surface px-4 py-4', shown(step === 2, '-translate-x-2 opacity-0'))}>
              {[0, 1, 2].map((i) => (
                <span key={i} className="typing-dot size-1.5 rounded-full bg-fg-4" style={{ animationDelay: `${i * 150}ms` }} />
              ))}
            </span>
            <div className={cn('flex flex-col items-start gap-2', shown(answered, 'translate-x-2 opacity-0'))}>
              <p className="rounded-2xl rounded-tl-sm border border-border bg-surface px-4 py-3 text-[13px] leading-relaxed text-fg shadow-[0_0_10px_rgb(0_0_0/0.04)]">
                Go to Settings, then API keys, then Rotate. The old key stops working right away, so update your apps first.
              </p>
              <span className={cn('inline-flex h-7 items-center gap-1.5 rounded-full border border-accent/20 bg-accent-soft pr-3 pl-2 text-xs text-accent', shown(step >= 4, 'translate-y-1 opacity-0'))}>
                <FileText className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span className="font-mono">docs/api-keys.md</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/*
 * 3. Track: one report followed through three stops, from the chat to a card in the Inbox to an
 * issue in the tracker. Rounds alternate a bug filed in Linear with a request filed in GitHub.
 */

/** The three members whose reports of the same bug are tracked in 3 and answered in 4. */
const reports = [
  { who: <Avatar src="/images/avatar-devon.webp" className="size-6 ring-1 ring-border" />, text: 'Magic link expired before the email came', where: '#help' },
  { who: <Avatar src="/images/avatar-maya.webp" className="size-6 ring-1 ring-border" />, text: 'Login link says expired, I just got it', where: '#bugs' },
  { who: <InitialAvatar letter="S" className="size-6 text-[10px]" />, text: 'Same here, the link is dead on arrival', where: '#help' },
];

type Tracked = {
  kind: string;
  arrived: string;
  who: ReactNode;
  where: string;
  message: string;
  more: string;
  tag: string;
  title: string;
  count: string;
  tracker: 'linear' | 'github';
  trackerName: string;
  id: string;
};

const tracked: Tracked[] = [
  {
    kind: 'Bug report',
    arrived: 'New report',
    who: reports[0].who,
    where: reports[0].where,
    message: reports[0].text,
    more: '+2 more reported it',
    tag: 'Bug',
    title: 'Magic link expires early',
    count: '3 reports',
    tracker: 'linear',
    trackerName: 'Linear',
    id: 'ENG-212',
  },
  {
    kind: 'Feature request',
    arrived: 'New request',
    who: reports[1].who,
    where: '#ideas',
    message: 'Could we export feedback as a CSV?',
    more: '+1 more asked',
    tag: 'Request',
    title: 'Export feedback as CSV',
    count: '2 requests',
    tracker: 'github',
    trackerName: 'GitHub',
    id: '#324',
  },
];

const TRACK_STEPS = [1300, 1300, 1300, 3200] as const;

/** A stop on the way: its number on the rail (a tick once it's behind you), where it is, and what's there. */
function Stop({
  number,
  label,
  meta,
  reached,
  done,
  last = false,
  children,
}: {
  number: number;
  label: string;
  meta?: string;
  reached: boolean;
  done: boolean;
  last?: boolean;
  children: ReactNode;
}) {
  const ease = 'transition-colors duration-300 ease-(--ease-out)';
  return (
    <div className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3">
      <div className="flex flex-col items-center">
        <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold', ease, reached ? 'bg-accent text-on-accent' : 'bg-surface text-fg-4 ring-1 ring-border-strong')}>
          {done ? <Check className="size-3" strokeWidth={3} aria-hidden="true" /> : number}
        </span>
        {!last && <span className={cn('my-1 w-px flex-1', ease, done ? 'bg-accent/60' : 'bg-border-strong')} />}
      </div>
      <div className={cn('min-w-0', !last && 'pb-3.5')}>
        <div className="flex h-5 items-center justify-between gap-2">
          <span className={cn('shrink-0 text-[11px] font-medium', ease, reached ? 'text-fg' : 'text-fg-4')}>{label}</span>
          {meta && <span className="truncate text-[11px] text-fg-4">{meta}</span>}
        </div>
        <div className={cn('mt-1.5', shown(reached, 'translate-y-1.5 opacity-35'))}>{children}</div>
      </div>
    </div>
  );
}

export function TrackDemo() {
  const { ref, step, round } = useLoop(TRACK_STEPS);
  const item = tracked[round % tracked.length];
  const carded = step >= 1;
  const approved = step >= 2;
  const filed = step === TRACK_STEPS.length - 1;
  const pills = [item.arrived, 'Waiting for your OK', 'You said yes', `Filed in ${item.trackerName}`];

  return (
    <div ref={ref} className="relative flex size-full items-center justify-center overflow-hidden px-5 py-8 select-none">
      <div className="w-full max-w-[25rem]">
        <DemoHeader
          icon={<Layers className="size-4" strokeWidth={1.75} aria-hidden="true" />}
          title={item.kind}
          meta={`From ${item.where} to ${item.trackerName}`}
          pill={<StepPill done={filed}>{pills[step]}</StepPill>}
        />

        {/* A new round is a new report, so the stops start fresh instead of fading from the last one. */}
        <div key={round} className="rise-in mt-4 flex flex-col">
          <Stop number={1} label={`In ${item.where}`} meta={item.more} reached done={carded}>
            <div className="flex items-center gap-2">
              {item.who}
              <p className="min-w-0 rounded-2xl rounded-tl-sm border border-border bg-surface px-3 py-2 text-[12px] leading-snug text-pretty text-fg shadow-[0_0_10px_rgb(0_0_0/0.04)]">{item.message}</p>
            </div>
          </Stop>

          <Stop number={2} label="In your Inbox" reached={carded} done={approved}>
            <div className="rounded-2xl border border-border bg-surface p-3 shadow-[0_12px_32px_-20px_rgb(29_28_26/0.35)]">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-5 shrink-0 items-center rounded-[5px] bg-fg/[0.06] px-1.5 text-[11px] font-medium text-fg-2">{item.tag}</span>
                <p className="truncate text-[13px] font-semibold text-fg">{item.title}</p>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] text-fg-3">{item.count}</span>
                {approved ? (
                  <span key="approved" className="rise-in inline-flex h-7 items-center gap-1.5 rounded-md bg-success-soft px-2.5 text-xs font-medium text-success">
                    <Check className="size-3.5" strokeWidth={2.5} aria-hidden="true" />
                    Approved
                  </span>
                ) : (
                  <span key="buttons" className="rise-in flex items-center gap-1.5">
                    <span className="inline-flex h-7 items-center rounded-md px-2.5 text-xs text-fg-2">Skip</span>
                    <span className="accent-surface inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium">Create issue</span>
                  </span>
                )}
              </div>
            </div>
          </Stop>

          <Stop number={3} label={`In ${item.trackerName}`} reached={filed} done={filed} last>
            <div className={cn('flex items-center gap-2 rounded-xl border bg-surface px-3 py-2.5 transition-[border-color] duration-300 ease-(--ease-out)', filed ? 'border-success/40' : 'border-border')}>
              <BrandLogo brand={item.tracker} className="size-4 shrink-0" />
              <span className="shrink-0 font-mono text-[11px] text-fg-3">{item.id}</span>
              <span className="truncate text-xs text-fg-2">{item.title}</span>
              <span className={cn('ml-auto inline-flex h-5 shrink-0 items-center gap-1 rounded bg-success-soft px-1.5 text-[11px] font-medium text-success', shown(filed, 'scale-75 opacity-0'))}>
                <Check className="size-3" strokeWidth={2.5} aria-hidden="true" />
                Filed
              </span>
            </div>
          </Stop>
        </div>

        <StepDashes count={TRACK_STEPS.length} step={step} />
      </div>
    </div>
  );
}

/*
 * 4. Close the loop: the issue from 3 closes, and one approved reply goes out to the three threads
 * the reports came from.
 */

const FIX_STEPS = [1300, 1300, 1300, 3200] as const;
const FIX_PILLS = ['Fix in progress', 'Closed in Linear', 'Reply approved', 'Posted to all 3'];

export function FixDemo() {
  const { ref, step } = useLoop(FIX_STEPS);
  const closed = step >= 1;
  const approved = step >= 2;
  const told = step === FIX_STEPS.length - 1;

  return (
    <div ref={ref} className="relative flex size-full items-center justify-center overflow-hidden px-5 py-8 select-none max-[27rem]:px-4">
      <div className="w-full max-w-[25rem]">
        <DemoHeader
          icon={<BrandLogo brand="linear" className="size-4" />}
          title="Magic link expires early"
          meta={
            <>
              ENG-212 ·{' '}
              <span key={closed ? 'done' : 'progress'} className={cn('rise-in inline-block font-medium', closed ? 'text-success' : 'text-warning')}>
                {closed ? 'Done' : 'In progress'}
              </span>
            </>
          }
          pill={<StepPill done={told}>{FIX_PILLS[step]}</StepPill>}
        />

        {/* The one reply, which waits for a yes. */}
        <div className={cn('rounded-2xl border border-border bg-surface p-3.5 shadow-[0_12px_32px_-20px_rgb(29_28_26/0.35)]', shown(closed, 'translate-y-2 opacity-40'))}>
          <div className="flex gap-2.5">
            <BotAvatar />
            <p className="text-[12px] leading-relaxed text-fg-2">This is fixed in v2.4. Thanks for reporting it, and sorry for the trouble.</p>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3">
            <span key={approved ? 'going' : 'draft'} className="rise-in text-[11px] text-fg-3">
              {approved ? 'Going to 3 threads' : 'Draft · waits for your OK'}
            </span>
            <span
              key={approved ? 'approved' : 'approve'}
              className={cn('rise-in inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium', approved ? 'bg-success-soft text-success' : 'accent-surface')}
            >
              {approved && <Check className="size-3.5" strokeWidth={2.5} aria-hidden="true" />}
              {approved ? 'Approved' : 'Approve reply'}
            </span>
          </div>
        </div>

        <div className="relative flex h-9 items-center justify-center" aria-hidden="true">
          <span className="absolute h-full w-px bg-border-strong" />
          <span className={cn('relative inline-flex h-6 items-center gap-1 rounded-full border border-border bg-surface px-2.5 text-[11px] font-medium text-fg-2 transition-[scale] duration-300 ease-(--ease-out)', approved && !told && 'scale-105')}>
            <Reply className="size-3 text-accent" strokeWidth={2} />
            Same reply, each thread
          </span>
        </div>

        {/* The threads the reports came from: each member's message, then the reply under it. */}
        <div className="grid grid-cols-3 gap-2 max-[27rem]:gap-1.5">
          {reports.map((report, i) => (
            <div
              key={report.text}
              className={cn('flex min-w-0 flex-col gap-2 rounded-xl border bg-surface p-2.5 transition-[border-color] duration-300 ease-(--ease-out) max-[27rem]:p-2', told ? 'border-success/40' : 'border-border')}
              style={{ transitionDelay: told ? `${i * 120}ms` : '0ms' }}
            >
              <div className="flex items-center justify-between gap-1">
                {report.who}
                <span className="text-[10px] text-fg-4">{report.where}</span>
              </div>
              <p className="line-clamp-2 text-[11px] leading-snug text-fg-3">{report.text}</p>
              <div
                key={told ? 'reply' : 'waiting'}
                className={cn('rise-in flex h-5 min-w-0 items-center gap-1.5 border-l-2 pl-1.5 text-[11px] max-[27rem]:pl-1', told ? 'border-accent font-medium text-fg' : 'border-border text-fg-4')}
                style={{ animationDelay: told ? `${i * 120}ms` : '0ms' }}
              >
                {told && (
                  <BotAvatar size="size-4" className="max-[27rem]:hidden" />
                )}
                <span className="truncate">{told ? 'Fixed in v2.4' : 'No reply yet'}</span>
              </div>
            </div>
          ))}
        </div>

        <StepDashes count={FIX_STEPS.length} step={step} />
      </div>
    </div>
  );
}
