import type { ReactNode } from 'react';
import { BookOpen, Bug, Check, FileText, Globe, MessageSquare, NotebookPen, Pencil, TrendingUp } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BrandLogo } from './brand-logo';
import { BrandMark } from './brand-mark';
import { BotAvatar } from './landing-parts';

/**
 * The pictures in the dashboard section's cards, after a reference the founder picked from three
 * versions. Each is a piece of the real dashboard, drawn large and allowed to
 * run off the edge of its card, over a soft accent glow. They are pictures, not UI: the card
 * labels them for screen readers.
 */

const sheet = 'bg-surface ring-1 ring-fg/[0.06] shadow-[0_18px_40px_-18px_color-mix(in_srgb,var(--accent)_40%,transparent),0_2px_4px_rgb(29_28_26/0.04)] dark:bg-surface-3';
/** The tile the mascot sits on, in the middle of the grid. */
const mascotTile = 'bg-surface ring-1 ring-accent-line shadow-[0_18px_30px_-12px_var(--accent)]';
const rise = 'transition-transform duration-300 ease-out group-hover:-translate-y-1 motion-reduce:transition-none';

function Tag({ children }: { children: ReactNode }) {
  return <span className="inline-flex h-5 items-center rounded-[5px] bg-fg/[0.06] px-1.5 text-[11px] font-medium text-fg-2">{children}</span>;
}

function InboxItem({ kind, title, meta, primary = false }: { kind: string; title: string; meta: string; primary?: boolean }) {
  return (
    <div className="flex w-52 shrink-0 flex-col gap-2 rounded-xl p-3.5 ring-1 ring-fg/[0.08]">
      <div className="flex items-center justify-between">
        <Tag>{kind}</Tag>
        <span className="text-[11px] text-fg-3">{meta}</span>
      </div>
      <span className="text-sm leading-snug font-medium tracking-tight text-fg">{title}</span>
      <div className="mt-1 flex gap-1.5">
        <span className={cn('inline-flex h-7 items-center rounded-lg px-2.5 text-xs font-medium', primary ? 'bg-accent text-on-accent' : 'bg-fg/[0.06] text-fg-2')}>Create issue</span>
        <span className="inline-flex h-7 items-center rounded-lg px-2.5 text-xs font-medium text-fg-2 ring-1 ring-fg/10">Skip</span>
      </div>
    </div>
  );
}

/** Inbox: the Inbox window itself, cropped by the card's right and bottom edges. */
export function InboxVisual() {
  return (
    <div className={cn('absolute top-9 right-[-7rem] bottom-[-2rem] left-7 flex flex-col rounded-tl-2xl border-t-[3px] border-accent', sheet, rise)}>
      <div className="flex items-center gap-1.5 border-b border-fg/[0.06] px-4 py-2.5">
        <span className="size-2 rounded-full bg-danger/70" />
        <span className="size-2 rounded-full bg-warning/70" />
        <span className="size-2 rounded-full bg-success/70" />
      </div>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-col">
          <span className="text-sm font-semibold tracking-tight text-fg">Inbox</span>
          <span className="text-xs text-fg-3">3 waiting for you</span>
        </div>
        <div className="flex gap-3">
          <InboxItem kind="Bug" title="Magic link expires before the email arrives" meta="4 reporters" primary />
          <InboxItem kind="Feature" title="Export feedback as CSV" meta="2 reporters" />
        </div>
      </div>
    </div>
  );
}

function AnswerRow({ icon, text, status, focus = false, className }: { icon: ReactNode; text: string; status: ReactNode; focus?: boolean; className?: string }) {
  return (
    <div className={cn('flex h-14 w-[20rem] max-w-[calc(100vw-4rem)] items-center gap-2.5 rounded-full pr-3 pl-4', sheet, focus ? rise : 'opacity-75', className)}>
      <span className="text-fg-3">{icon}</span>
      <span className={cn('flex-1 truncate text-[13px]', focus ? 'font-medium text-fg' : 'text-fg-2')}>{text}</span>
      {status}
    </div>
  );
}

const questionIcon = <MessageSquare className="size-4" strokeWidth={1.75} />;

const answered = (
  <span className="flex size-7 items-center justify-center rounded-full bg-success/15 text-success">
    <Check className="size-4" strokeWidth={2.5} />
  </span>
);

/** Answers: a column of answered questions, one of them fixed by you. */
export function AnswersVisual() {
  return (
    <div className="flex flex-col items-center gap-3.5">
      <AnswerRow icon={questionIcon} text="How do I rotate my API key?" status={answered} className="translate-x-5" />
      <AnswerRow
        icon={questionIcon}
        text="Does the SDK work on Deno?"
        focus
        className="-translate-x-4"
        status={
          <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-accent px-3 text-xs font-medium text-on-accent">
            <Pencil className="size-3" strokeWidth={2.25} />
            Fixed
          </span>
        }
      />
      <AnswerRow icon={questionIcon} text="Where do I find my invoices?" status={answered} className="translate-x-5" />
    </div>
  );
}

function GridTile({ children, center = false }: { children?: ReactNode; center?: boolean }) {
  if (center) {
    return (
      <span className={cn('flex size-[4.5rem] items-center justify-center rounded-[20px]', mascotTile, rise)}>
        <BrandMark className="size-12" />
      </span>
    );
  }
  return <span className="flex size-[4.5rem] items-center justify-center rounded-[20px] bg-surface/80 text-fg-4 ring-1 ring-fg/[0.07] dark:bg-surface-3/80">{children}</span>;
}

/** Knowledge: everything the bot reads, laid out as a grid around it. */
export function KnowledgeVisual() {
  const icon = 'size-7';
  return (
    <div className="absolute top-1/2 left-1/2 grid w-max -translate-x-1/2 -translate-y-1/2 grid-cols-5 gap-3 [mask-image:radial-gradient(ellipse_62%_70%_at_50%_50%,black_45%,transparent)]">
      <GridTile />
      <GridTile>
        <Globe className={icon} strokeWidth={1.5} />
      </GridTile>
      <GridTile />
      <GridTile>
        <NotebookPen className={icon} strokeWidth={1.5} />
      </GridTile>
      <GridTile />
      <GridTile>
        <FileText className={icon} strokeWidth={1.5} />
      </GridTile>
      <GridTile />
      <GridTile center />
      <GridTile>
        <BrandLogo brand="github" className="size-7 opacity-50" />
      </GridTile>
      <GridTile />
      <GridTile />
      <GridTile>
        <BookOpen className={icon} strokeWidth={1.5} />
      </GridTile>
      <GridTile />
      <GridTile>
        <Pencil className={icon} strokeWidth={1.5} />
      </GridTile>
      <GridTile />
    </div>
  );
}

/** A ring filled to `share` of the way round. */
function Ring({ share, children }: { share: number; children: ReactNode }) {
  const length = 2 * Math.PI * 20;
  return (
    <span className="relative flex size-12 shrink-0 items-center justify-center">
      <svg viewBox="0 0 48 48" className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx="24" cy="24" r="20" className="fill-none stroke-fg/[0.08] [stroke-width:3.5]" />
        <circle cx="24" cy="24" r="20" strokeDasharray={`${length * share} ${length}`} strokeLinecap="round" className={cn('fill-none [stroke-width:3.5]', share === 1 ? 'stroke-success' : 'stroke-accent')} />
      </svg>
      {children}
    </span>
  );
}

function ReportRow({ id, title, status, share, done = false, className }: { id: string; title: string; status: string; share: number; done?: boolean; className?: string }) {
  return (
    <div className={cn('flex h-[4.5rem] w-[22rem] items-center gap-3.5 rounded-full pr-4 pl-3', sheet, className)}>
      <Ring share={share}>{done ? <Check className="size-4 text-success" strokeWidth={2.5} /> : <Bug className="size-4 text-accent" strokeWidth={1.75} />}</Ring>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-mono text-xs font-medium text-fg">{id}</span>
        <span className="truncate text-[13px] text-fg-3">{title}</span>
      </div>
      <span className={cn('inline-flex h-7 items-center rounded-full px-2.5 text-xs font-medium', done ? 'bg-success/15 text-success' : 'bg-accent-soft text-accent')}>{status}</span>
    </div>
  );
}

/** Feedback: reports at different points on the way to shipped, running off the card. */
export function FeedbackVisual() {
  return (
    <div className="absolute top-7 left-1/2 flex origin-top -translate-x-1/2 scale-[0.82] flex-col gap-3.5 sm:-translate-x-[42%] sm:scale-100">
      <ReportRow id="ENG-212" title="Magic link expires early" status="Shipped" share={1} done className="translate-x-10" />
      <ReportRow id="ENG-219" title="CSV export times out" status="In progress" share={0.6} className={rise} />
      <ReportRow id="#318" title="Dark mode for the dashboard" status="Filed" share={0.25} className="translate-x-16 opacity-60" />
    </div>
  );
}

const topQuestions = [
  { topic: 'Password resets', count: 14 },
  { topic: 'Exporting to CSV', count: 9 },
  { topic: 'Deno support', count: 6 },
];

/** Overview: a teammate asks in #approvals what people asked most, and the bot answers with the week's top questions. */
export function TeamChatVisual() {
  return (
    <div className={cn('flex w-full max-w-md flex-col gap-3 px-6', rise)}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <BrandLogo brand="discord" className="size-3.5" />
        #approvals
      </div>
      <div className="flex items-end justify-end gap-2.5">
        <p className="max-w-[17rem] rounded-2xl rounded-br-sm bg-fg px-4 py-3 text-[13px] leading-relaxed text-bg shadow-[0_0_10px_rgb(0_0_0/0.05)]">What did people ask most this week?</p>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-warning-soft text-xs font-semibold text-warning ring-1 ring-border">A</span>
      </div>
      <div className="flex items-start gap-2.5">
        <BotAvatar />
        <div className="flex flex-col items-start gap-2">
          <ol className="flex flex-col gap-0.5 rounded-2xl rounded-tl-sm border border-border bg-surface px-4 py-3 text-[13px] leading-relaxed text-fg shadow-[0_0_10px_rgb(0_0_0/0.04)]">
            {topQuestions.map(({ topic, count }, index) => (
              <li key={topic}>
                <span className="text-fg-3">{index + 1}.</span> {topic} <span className="text-fg-3">· {count} times</span>
              </li>
            ))}
          </ol>
          <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-accent/20 bg-accent-soft pr-3 pl-2 text-xs text-accent">
            <TrendingUp className="size-3.5" strokeWidth={1.75} />
            Password resets up from 8 last week
          </span>
        </div>
      </div>
    </div>
  );
}
