'use client';

import { Check } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { MutationStatus } from '@/components/mutation-status';
import { SettingRow, SettingsCard } from '@/components/settings/card';
import { ErrorMessage, Loading } from '@/components/states';
import { Tabs } from '@/components/tabs';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { api } from '@/lib/api';
import { setupState } from '@/lib/setup';
import type { BillingInterval, BillingSummary, QuietReason, WorkspaceDetail } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { useMutation } from '@/lib/use-mutation';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';

/** Paid plans (docs/billing-plan.md): the wizard's plan step, Settings → Billing, and the paused banner. */

/** "December 25", with the year when it isn't this year (a yearly plan's next charge). */
function date(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
const count = (n: number) => n.toLocaleString('en-US');

type Plan = BillingSummary['plans'][number];

function priceOf(plan: Plan, interval: BillingInterval): { amount: string; per: string } {
  return interval === 'year' ? { amount: `$${plan.yearly}`, per: 'a year' } : { amount: `$${plan.monthly}`, per: 'a month' };
}

/** "$49 a month"; undefined for a plan that isn't on offer (Scale, set by hand). */
function priceText(plans: Plan[], id: string, interval: BillingInterval): string | undefined {
  const plan = plans.find((p) => p.id === id);
  if (!plan) return undefined;
  const { amount, per } = priceOf(plan, interval);
  return `${amount} ${per}`;
}

function featuresOf(plan: Plan): string[] {
  return [`${plan.communities === 1 ? 'One community' : `${count(plan.communities)} communities`}: Discord, Slack or Telegram`, `${count(plan.answers)} answers a month`, 'Bug reports and requests filed in your issue tracker', '“It’s fixed” replies to every member who reported it'];
}

/**
 * The two plans side by side, monthly or yearly. Choosing one opens Dodo's checkout, where the card
 * is taken; with a trial, nothing is charged for 7 days. `current` turns the buttons into plan changes.
 */
export function PlanPicker({
  wsId,
  summary,
  from,
  current,
  onChanged,
}: {
  wsId: string;
  summary: BillingSummary;
  from: 'setup' | 'settings';
  /** The plan it's on, and a change waiting for the next billing date. */
  current?: { plan: string | null; interval: BillingInterval | null; scheduled?: BillingSummary['scheduledChange'] };
  onChanged?: () => void;
}) {
  const [interval, setInterval] = useState<BillingInterval>(current?.interval ?? 'month');
  const go = useMutation();
  const [choosing, setChoosing] = useState<string | null>(null);
  const trial = summary.trialAvailable && !current;
  const chargeDay = new Date(Date.now() + summary.trialDays * 86_400_000).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

  async function choose(plan: Plan) {
    setChoosing(plan.id);
    if (current) {
      const staying = current.plan === plan.id && current.interval === interval;
      await go.run(
        () => api<BillingSummary>(`/w/${wsId}/billing/plan`, { method: 'POST', body: { plan: plan.id, interval } }),
        (out) => (staying ? `You stay on ${plan.name}.` : out.scheduledChange ? `Moving to ${plan.name} on ${date(out.scheduledChange.at)}. Nothing is charged before then.` : `Moved to ${plan.name}.`),
      );
      setChoosing(null);
      onChanged?.();
      return;
    }
    const out = await go.run(() => api<{ url: string }>(`/w/${wsId}/billing/checkout`, { method: 'POST', body: { plan: plan.id, interval, from } }), 'Opening checkout…');
    // Dodo's page takes the card; it sends the browser back to /w/<id>/billing/return.
    if (out) window.location.assign(out.url);
    else setChoosing(null);
  }

  return (
    <div className="flex flex-col gap-4">
      <Tabs
        label="Billing period"
        value={interval}
        onChange={(id) => setInterval(id as BillingInterval)}
        tabs={[
          { id: 'month', label: 'Monthly' },
          { id: 'year', label: 'Yearly · 2 months free' },
        ]}
        className="self-start"
      />
      <div className="grid gap-3 sm:grid-cols-2">
        {summary.plans.map((plan) => {
          const price = priceOf(plan, interval);
          const isCurrent = current?.plan === plan.id && current.interval === interval;
          const isScheduled = current?.scheduled?.plan === plan.id && current.scheduled.interval === interval;
          // With a change waiting, the current plan can be picked again: that keeps it.
          const keep = isCurrent && Boolean(current?.scheduled);
          let label: string;
          if (keep) label = `Stay on ${plan.name}`;
          else if (isCurrent) label = 'Your plan';
          else if (isScheduled) label = `Starts ${date(current!.scheduled!.at)}`;
          else if (current) label = `Move to ${plan.name}`;
          else if (trial) label = `Start ${summary.trialDays}-day trial`;
          else label = `Choose ${plan.name}`;
          return (
            <section key={plan.id} aria-label={plan.name} className={cn('card flex flex-col gap-4 p-4', plan.id === 'team' && 'ring-1 ring-accent/30')}>
              <div className="flex flex-col gap-1">
                <span className="text-sm font-semibold text-fg">{plan.name}</span>
                <span className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-semibold tracking-[-0.02em] text-fg">{price.amount}</span>
                  <span className="text-sm text-fg-3">{price.per}</span>
                </span>
              </div>
              <ul className="flex flex-1 flex-col gap-2 text-sm text-fg-2">
                {featuresOf(plan).map((f) => (
                  <li key={f} className="flex gap-2">
                    <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              <Button variant={plan.id === 'team' || keep ? 'default' : 'outline'} size="lg" disabled={!plan.available || (isCurrent && !keep) || isScheduled || (go.pending && choosing !== plan.id)} loading={go.pending && choosing === plan.id} onClick={() => void choose(plan)}>
                {label}
              </Button>
            </section>
          );
        })}
      </div>
      <MutationStatus m={go} />
      {!current && (
        <p className="text-sm text-fg-3">
          {trial ? `You won’t be charged until ${chargeDay}. Cancel any time before then. ` : 'You’re charged when you start. Cancel any time; the plan runs to the end of the period you paid for. '}
          Payments are handled by Dodo Payments. Prices in USD.
        </p>
      )}
    </div>
  );
}

const PLAN_NAMES: Record<string, string> = { team: 'Team', growth: 'Growth', scale: 'Scale' };

/** Why the bot is paused, in a sentence for the founder, with what to do next. */
function pausedText(reason: QuietReason, resets: string | null): string {
  switch (reason) {
    case 'no_plan':
      return 'The bot is paused until you start a plan. It isn’t reading or answering anything yet.';
    case 'payment_failed':
      return 'The bot is paused: the last payment failed. Update your card to start it again.';
    case 'ended':
      return 'The bot is paused: your plan ended. Your knowledge and history are kept.';
    case 'out_of_answers':
      return `The bot is paused: it has used this month’s answers${resets ? `. It starts again on ${date(resets)}` : ''}, or now if you move to a bigger plan.`;
  }
}

/** The line under the plan's name: the trial, the next charge, or when a cancelled plan ends. */
function planTiming(b: BillingSummary, price: string | undefined): string {
  if (b.inTrial) return `Trial until ${date(b.trialEndsAt)}. Then ${price}, charged to your card.`;
  if (b.cancelAtPeriodEnd) return `Cancelled. It runs until ${date(b.periodEnd)}.`;
  if (b.periodEnd) return `${price ? `${price}. ` : ''}Next charge on ${date(b.periodEnd)}.`;
  return price ?? '';
}

/** Who manages payment. Dodo's portal lists everything its customer pays for, so only the payer opens it. */
function paymentHelp(b: BillingSummary): string | null {
  const payer = b.payer;
  if (!payer || !b.hasPaymentMethod) return null;
  if (payer.you) return 'Card, invoices and cancelling are on Dodo Payments’ page.';
  if (payer.onTeam) return `Payment is managed by ${payer.name}. Only they can change the card, see invoices or cancel.`;
  let next = 'The owner can take over.';
  if (b.canTakeOver) next = 'As the owner, you can take over.';
  else if (b.cancelAtPeriodEnd) next = `Their plan ends on ${date(b.periodEnd)}; then choose a plan with your own card.`;
  return `Payment was managed by ${payer.name}, who has left the team. ${next}`;
}

/** Settings → Billing: the plan, this month's use, and the way to change it or the card. */
export function BillingSettings() {
  const ws = useWorkspace();
  const billing = useApi<BillingSummary>(`/w/${ws.wsId}/billing`);
  const portal = useMutation();
  const undo = useMutation();
  const takeOver = useMutation();
  const [changing, setChanging] = useState(false);
  const [confirmTakeOver, setConfirmTakeOver] = useState(false);
  if (billing.error && !billing.data) return <ErrorMessage onRetry={() => void billing.reload()}>{billing.error}</ErrorMessage>;
  const b = billing.data;
  if (!b || !ws.data) return <Loading rows={3} />;
  const admin = ws.data.role === 'admin';
  const reload = () => {
    void billing.reload();
    void ws.reload();
  };

  if (!b.enabled) return <SettingsCard title="Plan" description="Billing isn’t switched on for this server, so the bot runs without limits." />;

  const hasPlan = b.plan && !b.pending && (b.live || b.reason === 'out_of_answers' || b.reason === 'payment_failed');
  if (!hasPlan) {
    return (
      <SettingsCard title="Choose a plan" description={b.reason ? pausedText(b.reason, b.answerMonthEnd) : undefined}>
        {admin ? <PlanPicker wsId={ws.wsId} summary={b} from="settings" /> : <p className="text-sm text-fg-3">Ask an admin of this workspace to start a plan.</p>}
      </SettingsCard>
    );
  }

  const name = PLAN_NAMES[b.plan!] ?? b.plan!;
  const fullName = `${name}${b.interval === 'year' ? ', yearly' : ''}`;
  const used = b.answersLimit ? Math.min(100, Math.round((b.answersUsed / b.answersLimit) * 100)) : 0;
  const next = b.scheduledChange;
  // "Team" when the plan changes, "Growth, monthly" when only the billing period does.
  const nextName = next ? `${PLAN_NAMES[next.plan] ?? next.plan}${next.interval === 'year' ? ', yearly' : next.plan === b.plan ? ', monthly' : ''}` : '';
  const payer = b.payer;
  const payment = paymentHelp(b);

  return (
    <>
      {!b.live && b.reason && (
        <p role="status" className="rounded-xl bg-warning-soft px-4 py-3 text-sm text-fg">
          {pausedText(b.reason, b.answerMonthEnd)}
        </p>
      )}
      <SettingsCard
        flush
        title="Plan"
        description="What you pay, and what it includes."
        help={admin ? payment : [payment, 'Only admins change the plan.'].filter(Boolean).join(' ')}
        action={
          (admin || payer?.you) && (
            <>
              {admin && b.plan !== 'scale' && (
                <Button variant="outline" onClick={() => setChanging(true)}>
                  Change plan
                </Button>
              )}
              {b.canTakeOver && (
                <Button variant="outline" onClick={() => setConfirmTakeOver(true)}>
                  Take over payment
                </Button>
              )}
              {b.hasPaymentMethod && payer?.you && (
                <Button
                  variant={b.reason === 'payment_failed' ? 'default' : 'outline'}
                  loading={portal.pending}
                  onClick={() => void portal.run(() => api<{ url: string }>(`/w/${ws.wsId}/billing/portal`, { method: 'POST' }), 'Opening…').then((out) => out && window.location.assign(out.url))}
                >
                  {b.reason === 'payment_failed' ? 'Update card' : 'Manage payment'}
                </Button>
              )}
            </>
          )
        }
      >
        <SettingRow id="billing-plan" label={fullName} help={planTiming(b, priceText(b.plans, b.plan!, b.interval ?? 'month'))}>
          <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', b.live ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning')}>{b.live ? (b.inTrial ? 'Trial' : 'Active') : 'Paused'}</span>
        </SettingRow>
        {next && (
          <SettingRow id="billing-scheduled" label={`Moving to ${nextName} on ${date(next.at)}`} help={`Until then you keep ${fullName}. Nothing is charged before ${date(next.at)}; then ${priceText(b.plans, next.plan, next.interval) ?? 'the new price'}.`}>
            {admin && (
              <Button variant="outline" loading={undo.pending} onClick={() => void undo.run(() => api(`/w/${ws.wsId}/billing/scheduled-change`, { method: 'DELETE' }), `You stay on ${name}.`).then((out) => out && reload())}>
                Undo
              </Button>
            )}
          </SettingRow>
        )}
        <SettingRow id="billing-answers" label="Answers this month" help={b.answerMonthEnd ? `The count starts again on ${date(b.answerMonthEnd)}.` : undefined}>
          <span className="flex w-40 flex-col items-end gap-1.5">
            <span className="text-sm text-fg tabular-nums">
              {count(b.answersUsed)} of {count(b.answersLimit ?? 0)}
            </span>
            <span aria-hidden className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
              <span className={cn('block h-full rounded-full', used >= 100 ? 'bg-danger' : used >= 80 ? 'bg-warning' : 'bg-accent')} style={{ width: `${used}%` }} />
            </span>
          </span>
        </SettingRow>
        <SettingRow id="billing-communities" label="Communities" help={<Link href={`/w/${ws.wsId}/settings/communities`} className="text-accent hover:underline">Manage communities</Link>}>
          <span className="text-sm text-fg tabular-nums">
            {b.communitiesUsed} of {b.communitiesLimit}
          </span>
        </SettingRow>
      </SettingsCard>
      <MutationStatus m={portal} />
      <MutationStatus m={undo} />
      <MutationStatus m={takeOver} />
      <Modal open={confirmTakeOver} onClose={() => setConfirmTakeOver(false)} label="Take over payment">
        <div className="flex flex-col gap-4 p-5">
          <div className="flex flex-col gap-1">
            <h2 className="text-base font-semibold text-fg">Take over payment</h2>
            <p className="text-sm text-fg-3">
              {payer?.name} pays for this plan with their card and has left the team. Taking over stops their plan at the end of what they paid for, on {date(b.periodEnd)}, so their card isn’t charged again. Then choose a plan here with your own card.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmTakeOver(false)}>
              Cancel
            </Button>
            <Button
              loading={takeOver.pending}
              onClick={() =>
                void takeOver.run(() => api(`/w/${ws.wsId}/billing/take-over`, { method: 'POST' }), `${payer?.name}’s plan ends on ${date(b.periodEnd)}. Choose your plan then.`).then((out) => {
                  setConfirmTakeOver(false);
                  if (out) reload();
                })
              }
            >
              Take over
            </Button>
          </div>
        </div>
      </Modal>
      <Modal open={changing} onClose={() => setChanging(false)} label="Change plan" width="lg">
        <div className="flex flex-col gap-4 p-5">
          <div className="flex flex-col gap-1">
            <h2 className="text-base font-semibold text-fg">Change plan</h2>
            <p className="text-sm text-fg-3">
              {b.inTrial
                ? 'Your trial keeps running; the first charge is for the plan you pick.'
                : 'Moving up, or to yearly, starts now and charges the difference. Moving down, or to monthly, starts at your next charge, with nothing charged now.'}
            </p>
          </div>
          <PlanPicker
            wsId={ws.wsId}
            summary={b}
            from="settings"
            current={{ plan: b.plan, interval: b.interval, scheduled: b.scheduledChange }}
            onChanged={() => {
              setChanging(false);
              reload();
            }}
          />
        </div>
      </Modal>
    </>
  );
}

/**
 * One line across the dashboard while the bot answers no one, with the way out for admins:
 * unfinished setup first (its last step is the plan), then a plan that's missing or stopped.
 */
export function PausedBanner({ data, wsId }: { data: WorkspaceDetail; wsId: string }) {
  const b = data.billing;
  const toDo = setupState(data).toDo;
  const paused = b?.enabled && !b.live && b.reason ? b.reason : null;
  if (toDo === 0 && !paused) return null;
  const admin = data.role === 'admin';
  let line: { text: string; href: string; action: string };
  if (toDo > 0) {
    line = { text: `The bot answers no one until setup is done: ${toDo === 1 ? '1 step is' : `${toDo} steps are`} left.`, href: `/setup/${wsId}`, action: 'Finish setup' };
  } else {
    const reason = paused as QuietReason;
    const action = reason === 'payment_failed' ? 'Update card' : reason === 'out_of_answers' ? 'Change plan' : 'Choose a plan';
    line = { text: pausedText(reason, b.answerMonthEnd), href: `/w/${wsId}/settings/billing`, action };
  }
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-warning-soft px-4 py-2 text-sm text-fg md:px-6 lg:rounded-t-xl">
      <span className="min-w-0 flex-1">{line.text}</span>
      {admin ? (
        <Link href={line.href} className="font-medium text-accent hover:underline">
          {line.action}
        </Link>
      ) : (
        <span className="text-fg-3">Ask an admin.</span>
      )}
    </div>
  );
}
