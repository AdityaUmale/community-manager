'use client';

import { CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { BotProfileForm } from '@/components/bot-profile';
import { ChannelPicker } from '@/components/channel-picker';
import { CommunityTypePicker } from '@/components/community-type-picker';
import { DiscordAdd } from '@/components/discord-add';
import { BrandLogo, type Brand } from '@/components/landing/brand-logo';
import { SlackInstall } from '@/components/slack-install';
import { AddSourceForm, SourceList } from '@/components/sources';
import { ErrorMessage, Loading } from '@/components/states';
import { TelegramSetup } from '@/components/telegram-setup';
import { PlanPicker } from '@/components/billing';
import { Button } from '@/components/ui/button';
import { communityLabel } from '@/components/source-tag';
import { ships } from '@/lib/community-types';
import { setupState } from '@/lib/setup';
import type { BillingSummary, WorkspaceDetail } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';
import { WIZARD_STEPS, WizardFrame } from './wizard-frame';

const STEPS = ['about', 'connect', 'channels', 'docs', 'plan', 'done'] as const;
/** Built once: WizardFrame logs a step view when `steps` changes identity. */
const STEPS_WITH_PLAN = [...WIZARD_STEPS, 'Plan'] as const;
type Step = (typeof STEPS)[number];

/** Where someone arriving without a ?step lands: the first thing not done yet. */
function firstStep(d: WorkspaceDetail): Step {
  const setup = setupState(d);
  if (!d.communities.some((c) => c.status === 'active')) return 'connect';
  if (!setup.answers) return 'channels';
  if (!setup.docs && !setup.docsSyncing) return 'docs';
  if (needsPlan(d)) return 'plan';
  return 'done';
}

/** Billing is on and no plan has started: the last step is the plan (docs/billing-plan.md). */
const needsPlan = (d: WorkspaceDetail) => Boolean(d.billing?.enabled && !d.billing.live && d.billing.reason === 'no_plan');

/**
 * The rest of onboarding, after `/start` made the workspace: connect the community, pick its
 * channels and add docs, one screen each, and on to the dashboard. A tracker (Linear or GitHub)
 * isn't part of it: most communities don't need one, and the ones that do connect it in Settings.
 * The step is in the address (?step=), so a reload and a sign-in round trip come back to it.
 */
export function SetupWizard() {
  const ws = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // Arriving without a ?step, the first unfinished one is pinned in the address, so finishing it
  // doesn't jump ahead on its own: Continue moves on.
  const pinned = params.get('step');
  const landing = ws.data && !pinned ? firstStep(ws.data) : null;
  useEffect(() => {
    if (landing) router.replace(`${pathname}?step=${landing}`);
  }, [landing, pathname, router]);
  // While a doc is being read, look again every few seconds, so "Almost there" turns into "live" by itself.
  const reading = ws.data ? setupState(ws.data).docsSyncing : false;
  const reloadWs = ws.reload;
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(() => void reloadWs(), 3_000);
    return () => clearInterval(timer);
  }, [reading, reloadWs]);

  // Docs pasted (or a PDF picked, or a site typed) but not added yet: Continue adds them.
  const [draft, setDraft] = useState<(() => Promise<boolean>) | null>(null);
  const onDraft = useCallback((save: (() => Promise<boolean>) | null) => setDraft(() => save), []);
  const [saving, setSaving] = useState(false);

  if (ws.error && !ws.data) return <Centered><ErrorMessage onRetry={() => void ws.reload()}>{ws.error}</ErrorMessage></Centered>;
  if (!ws.data) return <Centered><Loading rows={3} /></Centered>;
  const data = ws.data;
  const reload = () => void ws.reload();
  const dashboard = `/w/${ws.wsId}`;

  if (data.role !== 'admin')
    return (
      <WizardFrame step={null} title="An admin sets this up" description="Only admins of this workspace connect communities, pick channels and add docs." exit={dashboard}>
        <Link href={dashboard} className="text-sm font-medium text-accent hover:underline">
          Go to the dashboard
        </Link>
      </WizardFrame>
    );

  const asked = params.get('step');
  const step: Step = STEPS.includes(asked as Step) ? (asked as Step) : firstStep(data);
  const index = STEPS.indexOf(step);
  const go = (next: Step) => {
    const query = new URLSearchParams(params.toString());
    query.set('step', next);
    router.replace(`${pathname}?${query}`);
  };
  const back = index > 0 ? () => go(STEPS[index - 1]) : undefined;
  const setup = setupState(data);
  const connected = data.communities.filter((c) => c.status === 'active');
  // Once a community is in, the dashboard has something to show; before that, there's no way out but forward.
  const exit = connected.length ? dashboard : undefined;
  const billingOn = Boolean(data.billing?.enabled);
  const steps = billingOn ? STEPS_WITH_PLAN : WIZARD_STEPS;
  // The bot works once it's set up and, with billing on, once a plan is live.
  const live = setup.live && (!billingOn || data.billing.live);


  switch (step) {
    case 'about':
      return (
        <WizardFrame steps={steps} step={0} title={`What is ${data.workspace.guildName} about?`} description="The bot uses words that fit, asks for the right details when something's wrong, and knows what “done” means for you." onNext={() => go('connect')} exit={exit}>
          <CommunityTypePicker wsId={ws.wsId} settings={data.settings} onSaved={reload} />
        </WizardFrame>
      );

    case 'connect':
      return (
        <WizardFrame
          steps={steps}
          step={1}
          title="Add the bot to your community"
          description="Where your members talk: a Discord server, a Telegram group or a Slack workspace. You can add more later in Settings."
          onBack={back}
          onNext={() => go('channels')}
          nextDisabled={!connected.length}
          hint={!connected.length ? 'Add the bot somewhere to continue.' : undefined}
          exit={exit}
        >
          {connected.length > 0 && (
            <ul className="flex flex-col gap-2">
              {connected.map((c) => (
                <li key={c.id} className="flex items-center gap-3 rounded-xl bg-success-soft px-3 py-2.5 text-sm">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface">
                    <BrandLogo brand={c.platform as Brand} className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium text-fg">{communityLabel(c)}</span>
                  <CheckCircle2 className="size-4 shrink-0 text-success" aria-label="Connected" />
                </li>
              ))}
            </ul>
          )}
          {/* All three always show, so a founder sees their platform is supported even where this server hasn't switched it on yet. */}
          <Option brand="discord" title="Discord" text="Connect your Discord account, then add the bot to a server you manage." unavailable={!data.discordEnabled}>
            <DiscordAdd workspaceId={ws.wsId} onDone={reload} returnTo={`/setup/${ws.wsId}?step=connect`} />
          </Option>
          <Option brand="telegram" title="Telegram" text="Link your Telegram account, then add the bot to your group." unavailable={!data.telegramEnabled}>
            <TelegramSetup workspaceId={ws.wsId} onDone={reload} />
          </Option>
          <Option brand="slack" title="Slack" text="Install the app in your Slack workspace." unavailable={!data.slackEnabled}>
            <SlackInstall workspaceId={ws.wsId} />
          </Option>
        </WizardFrame>
      );

    case 'channels':
      return (
        <WizardFrame
          steps={steps}
          step={2}
          title="Where should the bot read and answer?"
          description="Tick Read where people post questions, bug reports and requests. Tick Answer where the bot may reply. It never reads a channel you don't pick."
          onBack={back}
          onNext={() => go('docs')}
          nextDisabled={!setup.answers}
          hint={!setup.answers ? 'Pick at least one Answer channel and save.' : undefined}
          exit={exit}
        >
          <ChannelPicker wsId={ws.wsId} settings={data.settings} onSaved={reload} />
        </WizardFrame>
      );

    case 'docs':
      return (
        <WizardFrame
          steps={steps}
          step={3}
          title="What should it answer from?"
          description="Paste your docs, upload a PDF or point it at your docs site. The bot answers only from these and from what your team says in your community."
          onBack={back}
          onNext={async () => {
            // What's in the form is added first; if that fails, the form says why and the step stays.
            if (draft) {
              setSaving(true);
              const saved = await draft();
              setSaving(false);
              if (!saved) return;
            }
            go(needsPlan(data) ? 'plan' : 'done');
          }}
          nextLoading={saving}
          nextDisabled={!setup.docs && !setup.docsSyncing && !draft}
          hint={docsHint(setup, Boolean(draft))}
          exit={exit}
        >
          {data.sources.length > 0 && (
            <div className="card overflow-hidden">
              <SourceList wsId={ws.wsId} sources={data.sources} onChange={reload} bare />
            </div>
          )}
          <div className="card p-4">
            <AddSourceForm wsId={ws.wsId} onAdded={reload} onDraft={onDraft} />
          </div>
        </WizardFrame>
      );

    case 'plan':
      return <PlanStep wsId={ws.wsId} steps={steps} live={data.billing?.live ?? true} onBack={() => go('docs')} onNext={() => go('done')} exit={exit} />;

    case 'done':
      return (
        <WizardFrame
          step={null}
          title={live ? 'Your bot is live' : 'Almost there'}
          description={live ? `It answers questions in your Answer channels in ${data.workspace.guildName} now, and brings what needs you to the Inbox.` : billingOn && !data.billing.live ? 'It starts reading and answering once your plan starts.' : 'It starts answering once it has an Answer channel and a doc it has finished reading.'}
          onBack={() => go(billingOn ? 'plan' : 'docs')}
          onNext={() => router.push(dashboard)}
          nextLabel="Open your dashboard"
        >
          <ul className="card flex flex-col divide-y divide-border">
            <Done ok={connected.length > 0} label="Community" text={connected.map((c) => communityLabel(c)).join(', ') || 'Not connected yet'} onEdit={() => go('connect')} />
            <Done ok={setup.answers} label="Channels" text={setup.answers ? `${data.settings.readChannelIds.length} read · ${data.settings.answerChannelIds.length} answered in` : 'None picked yet'} onEdit={() => go('channels')} />
            <Done ok={setup.docs} label="Docs" text={docsSummary(data, setup)} onEdit={() => go('docs')} />
            {billingOn && <Done ok={data.billing.live} label="Plan" text={data.billing.live ? (data.billing.inTrial && data.billing.trialEndsAt ? `Trial until ${new Date(data.billing.trialEndsAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}` : 'Active') : 'Not started'} onEdit={() => go('plan')} />}
          </ul>
          {connected.some((c) => c.platform === 'discord') && <BotLook wsId={ws.wsId} settings={data.settings} onSaved={reload} />}
          {ships(data.settings.communityType) && !setup.tracker && (
            <p className="text-sm text-fg-3">
              Want bug reports filed for you? Connect Linear, GitHub, Jira, GitLab, Asana or ClickUp any time in{' '}
              <Link href={`/w/${ws.wsId}/settings/trackers`} className="font-medium text-accent hover:underline">
                Settings, Issue trackers
              </Link>
              .
            </p>
          )}
          <p className="text-sm text-fg-3">Later, under Setup in the dashboard, you can check the summary the bot drafts from your docs and import the last 30 days of messages.</p>
        </WizardFrame>
      );
  }
}

/** The closing summary's docs line: how many are ready, or that they're being read. */
function docsSummary(data: WorkspaceDetail, setup: ReturnType<typeof setupState>): string {
  if (setup.docs) return `${data.sources.filter((s) => s.status === 'ready').length} ready`;
  if (setup.docsSyncing) return 'Being read';
  return 'None yet';
}

/** Why Continue waits on the docs step, or what it will do. */
function docsHint(setup: ReturnType<typeof setupState>, draft: boolean): string | undefined {
  if (draft) return 'Continue adds what you entered.';
  if (!setup.docs && !setup.docsSyncing) return 'Add at least one doc to continue.';
  if (!setup.docs) return 'Still reading your docs; you can go on.';
  return undefined;
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto flex min-h-dvh w-full max-w-[600px] flex-col justify-center px-4">{children}</div>;
}

/** One way to connect a community: the platform's logo and name, a line, then its own flow, or a note when this server hasn't switched it on. */
function Option({ brand, title, text, unavailable = false, children }: { brand: Brand; title: string; text: string; unavailable?: boolean; children: React.ReactNode }) {
  return (
    <section className={cn('card flex flex-col gap-3 p-4', unavailable && 'bg-surface-2/50')}>
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface-2">
          <BrandLogo brand={brand} className="size-[18px]" />
        </span>
        <span className="flex flex-col">
          <span className="text-sm font-semibold text-fg">{title}</span>
          <span className="text-xs text-fg-3">{unavailable ? `${title} isn’t switched on here yet.` : text}</span>
        </span>
      </div>
      {!unavailable && children}
    </section>
  );
}

/** Optional, on the closing screen: the bot's name and logo in the Discord server, folded until asked for. */
function BotLook({ wsId, settings, onSaved }: { wsId: string; settings: WorkspaceDetail['settings']; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const done = Boolean(settings.botName || settings.botAvatarUrl);
  return (
    <section aria-label="Bot name and logo" className="card flex flex-col gap-4 p-4">
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface-2">
          <BrandLogo brand="discord" className="size-[18px]" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold text-fg">{done ? 'Your name and logo are set' : 'Give the bot your name and logo'}</span>
          <span className="text-xs text-fg-3">Optional. How it looks in your Discord server; you can change it any time in Settings, Bot profile.</span>
        </span>
        {!open && (
          <Button variant="outline" size="sm" onClick={() => setOpen(true)} aria-expanded={false}>
            {done ? 'Change' : 'Personalize'}
          </Button>
        )}
      </div>
      {open && <BotProfileForm wsId={wsId} settings={settings} onSaved={onSaved} />}
    </section>
  );
}

/** A row of the closing summary: done or not, what it is, and a way back to change it. */
function Done({ ok, label, text, onEdit }: { ok: boolean; label: string; text: string; onEdit: () => void }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <CheckCircle2 className={cn('size-4 shrink-0', ok ? 'text-success' : 'text-warning')} aria-label={ok ? 'Done' : 'Not done'} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium text-fg">{label}</span>
        <span className="truncate text-xs text-fg-3">{text}</span>
      </span>
      <Button variant="ghost" size="sm" onClick={onEdit}>
        Change
      </Button>
    </li>
  );
}

/** The last step with billing on: pick a plan and start the trial on Dodo's checkout. */
function PlanStep({ wsId, steps, live, onBack, onNext, exit }: { wsId: string; steps: readonly string[]; live: boolean; onBack: () => void; onNext: () => void; exit?: string }) {
  const billing = useApi<BillingSummary>(`/w/${wsId}/billing`);
  const b = billing.data;
  return (
    <WizardFrame
      steps={steps}
      step={steps.length - 1}
      title={live ? 'Your plan is on' : b?.trialAvailable === false ? 'Choose a plan' : 'Start your 7-day trial'}
      description={live ? 'The bot reads and answers from now on.' : 'Pick a plan. The bot starts reading and answering as soon as it begins. You can change plans any time.'}
      onBack={onBack}
      onNext={live ? onNext : undefined}
      exit={exit}
    >
      {billing.error && !b ? <ErrorMessage onRetry={() => void billing.reload()}>{billing.error}</ErrorMessage> : !b ? <Loading rows={3} /> : !live && <PlanPicker wsId={wsId} summary={b} from="setup" />}
    </WizardFrame>
  );
}
