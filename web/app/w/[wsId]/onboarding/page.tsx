'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { BotProfileForm } from '@/components/bot-profile';
import { ChannelPicker } from '@/components/channel-picker';
import { CommunityTypePicker } from '@/components/community-type-picker';
import { ConnectionEditor } from '@/components/connection-editor';
import { MutationStatus } from '@/components/mutation-status';
import { AddSourceForm, SourceList } from '@/components/sources';
import { Check, CheckCircle2 } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { ErrorMessage, Loading, Notice } from '@/components/states';
import { useToast } from '@/components/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CharCount, Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { approvalPlace, brand } from '@/lib/brand';
import { communityTypeLabel, ships } from '@/lib/community-types';
import { setupState } from '@/lib/setup';
import { isTracker, TRACKER_PROVIDERS, TRACKERS, type TrackerProvider } from '@/lib/trackers';
import type { Channel, Profile } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { useMutation } from '@/lib/use-mutation';
import { cn, formatDate } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';

export default function OnboardingPage() {
  const ws = useWorkspace();
  const connect = useMutation();
  const importer = useMutation();
  const channels = useApi<{ channels: Channel[] }>(`/w/${ws.wsId}/channels`);
  const reload = () => void ws.reload();
  const setup = ws.data ? setupState(ws.data) : null;

  // Docs index in the background; refresh until they're ready so the checklist updates by itself.
  const syncing = Boolean(setup?.docsSyncing);
  const reloadWorkspace = ws.reload;
  useEffect(() => {
    if (!syncing) return;
    const timer = setInterval(() => void reloadWorkspace(), 3_000);
    return () => clearInterval(timer);
  }, [syncing, reloadWorkspace]);

  // Going live happens at the end of a long page, so say it where it's seen.
  const toast = useToast();
  const wasLive = useRef<boolean | null>(null);
  const live = setup?.live ?? null;
  useEffect(() => {
    if (live === null) return;
    if (wasLive.current === false && live) toast({ message: 'Your bot is live. It answers questions in your Answer channels now.' });
    wasLive.current = live;
  }, [live, toast]);

  async function startConnect(provider: TrackerProvider) {
    const res = await connect.run(() => api<{ redirectUrl: string }>(`/w/${ws.wsId}/connect/${provider}`, { method: 'POST' }), 'Opening the sign-in page…');
    if (res) window.location.href = res.redirectUrl;
  }

  const names = (ids: string[]) =>
    ids
      .map((id) => {
        const c = channels.data?.channels.find((x) => x.id === id);
        return c?.community.platform === 'telegram' ? c.name : `#${c?.name ?? 'channel'}`;
      })
      .join(', ');
  const only = (platform: string) => Boolean(ws.data?.communities.length) && ws.data!.communities.every((c) => c.platform === platform);
  const telegramOnly = only('telegram');
  const slackOnly = only('slack');
  // Discord is the only platform whose past messages can be imported.
  const hasDiscord = Boolean(ws.data?.communities.some((c) => c.platform === 'discord'));
  const approvals = approvalPlace(ws.data?.workspace.approvalPlatform ?? 'discord');

  // Only the steps the bot needs to answer count toward "done"; the optional ones are listed after.
  const required = setup ? [true, setup.answers, setup.docs] : [];
  const optional = setup ? [Boolean(ws.data?.settings.communityTypeChosen), Boolean(ws.data?.profile?.editedAt), setup.tracker, !hasDiscord || setup.imported] : [];
  const communityType = ws.data?.settings.communityType;
  const done = required.filter(Boolean).length;
  const optionalLeft = optional.filter((d) => !d).length;

  if (ws.data?.role === 'member') {
    return (
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6">
        <PageHeader title="Setup" description="Only admins of this workspace can change where the bot reads and answers, or connect trackers. Ask one of them." />
        <p className="text-sm text-fg-2">
          You can still answer questions in the{' '}
          <Link className="text-accent hover:underline" href={`/w/${ws.wsId}/inbox`}>
            Inbox
          </Link>
          , and add docs and facts in{' '}
          <Link className="text-accent hover:underline" href={`/w/${ws.wsId}/memories`}>
            Knowledge
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6">
      <PageHeader
        title="Setup"
        description="A few short steps. The bot answers as soon as it has channels and docs; the rest can wait."
        actions={
          setup &&
          (setup.live ? (
            <div className="flex items-center gap-2 text-xs text-fg-3">
              <Badge variant="success" dot>
                Live
              </Badge>
              {optionalLeft > 0 && <span>{optionalLeft === 1 ? '1 optional step left' : `${optionalLeft} optional steps left`}</span>}
            </div>
          ) : (
            <div className="flex items-center gap-2.5 text-xs text-fg-3" aria-label={`${done} of ${required.length} required steps done`}>
              <span className="font-mono tabular-nums">
                {done}/{required.length}
              </span>
              <span className="h-1.5 w-28 overflow-hidden rounded-full bg-surface-3">
                <span className="block h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${(done / required.length) * 100}%` }} />
              </span>
            </div>
          ))
        }
      />
      <Suspense>
        <ConnectResult chosen={Boolean(setup?.tracker)} />
      </Suspense>
      {!ws.data && !ws.error && <Loading />}
      {ws.data && setup && (
        <>
          {setup.live ? (
            <div role="status" className="flex flex-col gap-1 rounded-2xl border border-success/25 bg-success-soft p-4 text-sm">
              <p className="flex items-center gap-1.5 font-semibold text-success">
                <CheckCircle2 className="size-4 shrink-0" aria-hidden />
                <span>Your bot is live in {ws.data.workspace.guildName}.</span>
              </p>
              <p className="text-fg-2">
                It answers questions in {names(ws.data.settings.answerChannelIds)}. What it can&apos;t answer, and every bug report and request, comes to you in the{' '}
                <Link className="text-accent hover:underline" href={`/w/${ws.wsId}/inbox`}>
                  Inbox
                </Link>{' '}
                and in {approvals}. Try it: ask a question in {names(ws.data.settings.answerChannelIds.slice(0, 1))}.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-0.5 rounded-2xl border border-warning/25 bg-warning-soft p-4 text-sm">
              <p className="font-semibold text-warning">
                {setup.toDo === 1 ? '1 step' : `${setup.toDo} steps`} left before the bot answers anyone.
              </p>
              <p className="text-fg-2">Until then it doesn&apos;t post anything in your community.</p>
            </div>
          )}

          <details open={!setup.live} className="card p-4 text-sm">
            <summary className="font-medium text-fg">What the bot does on its own, and what waits for you</summary>
            <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-fg-2 marker:text-fg-4">
              <li>
                <strong>On its own:</strong> answers questions in your Answer channels, and wherever someone @mentions it, only when your docs or your team&apos;s facts cover them. Each reply is marked “Automated reply”. It also thanks people for bug reports and requests in one line.
              </li>
              <li>
                <strong>Only after you say yes:</strong> filing issues in your tracker, answering questions it isn&apos;t sure about, and telling people their fix shipped.
              </li>
              <li>
                <strong>Never:</strong> pings @everyone, @here or roles, or reads channels you didn&apos;t pick (except a message that @mentions it).
              </li>
            </ul>
          </details>

          <ol className="flex flex-col gap-3">
            <Step n={1} title={telegramOnly ? 'Add the bot to your group' : slackOnly ? 'Add the bot to your Slack workspace' : 'Add the bot to your server'} done summary={`The bot is in ${ws.data.workspace.guildName}.`}>
              {ws.data.workspace.approvalPlatform === 'telegram' ? (
                <p className="text-sm">The bot is in {ws.data.workspace.guildName}. Cards that need your OK go to your private chat with the bot in Telegram.</p>
              ) : (
                <p className="text-sm">
                  The bot is in {ws.data.workspace.guildName}. Cards that need your OK go to {brand.approvalChannel}, a private channel the bot creates when you pick channels below
                  {ws.data.workspace.approvalPlatform === 'slack' ? ' and invites you to' : ''}
                  {ws.data.workspace.approvalChannelId ? ' (created)' : ''}.
                </p>
              )}
              {ws.data.communities.some((c) => c.platform === 'telegram' && c.status !== 'removed' && !c.readsAll) && (
                <p className="text-sm text-danger">The bot only sees messages in your Telegram group that mention it. Make it an admin there, or turn off its privacy mode in BotFather and add it again.</p>
              )}
              {hasDiscord && (
                <details className="text-sm">
                  <summary className="w-fit font-medium text-fg">Give the bot its own name and logo (optional)</summary>
                  <div className="mt-3">
                    <BotProfileForm wsId={ws.wsId} settings={ws.data.settings} onSaved={reload} />
                  </div>
                </details>
              )}
            </Step>
            <Step n={2} title="What is your community about?" optional done={ws.data.settings.communityTypeChosen} summary={`${communityTypeLabel(ws.data.settings.communityType)}.`}>
              <p className="text-sm text-fg-3">The bot uses words that fit, asks for the right details when something&apos;s wrong, and knows what &ldquo;done&rdquo; means for you.</p>
              <CommunityTypePicker wsId={ws.wsId} settings={ws.data.settings} onSaved={reload} />
            </Step>
            <Step n={3} title="Pick channels" done={setup.answers} summary={setup.answers ? `Reads ${names(ws.data.settings.readChannelIds)}; answers in ${names(ws.data.settings.answerChannelIds)}.` : undefined}>
              <p className="text-sm text-fg-3">Tick Read where people post questions, bug reports and requests. Tick Answer where the bot may reply.</p>
              <ChannelPicker wsId={ws.wsId} settings={ws.data.settings} onSaved={reload} />
            </Step>
            <Step n={4} title="Add your docs" done={setup.docs} summary={setup.docs ? `${ws.data.sources.length} added.` : undefined}>
              <p className="text-sm text-fg-3">The bot answers only from these and from what your team says in your community.</p>
              <SourceList wsId={ws.wsId} sources={ws.data.sources} onChange={reload} />
              <AddSourceForm wsId={ws.wsId} onAdded={reload} />
            </Step>
            <Step n={5} title={ships(communityType) ? 'Check the product summary' : 'Check the summary'} optional live={setup.live} done={Boolean(ws.data.profile?.editedAt)} summary="Saved.">
              <p className="text-sm text-fg-3">The bot drafts this from your docs and reads it before every answer. Fix anything that&apos;s wrong.</p>
              <ProfileForm key={ws.data.profile ? 'profile' : 'empty'} wsId={ws.wsId} profile={ws.data.profile} onSaved={reload} />
            </Step>
            <Step n={6} title="Connect your issue tracker" optional live={setup.live} done={setup.tracker} summary="Connected.">
              <p className="text-sm text-fg-3">The bot files bug reports and requests there by itself, adds them to an open issue when one already covers them, and tells the people who reported them once the fix is live.</p>
              {!ships(communityType) && <p className="text-sm text-fg-3">You can skip this: without a tracker, the Inbox is your list. Mark each request Done with a line about what you did, and everyone who asked is told.</p>}
              {ws.data.connections.map((c) => (
                <ConnectionEditor key={c.id} wsId={ws.wsId} connection={c} hasGitHub={Boolean(ws.data?.connections.some((x) => x.provider === 'github'))} onSaved={reload} />
              ))}
              <div className="flex flex-wrap gap-2">
                {TRACKER_PROVIDERS
                  .filter((p) => !ws.data?.connections.some((c) => c.provider === p))
                  .map((p) => (
                    <Button key={p} variant="outline" disabled={connect.pending} onClick={() => void startConnect(p)}>
                      {ws.data?.connections.length ? 'Also connect' : 'Connect'} {TRACKERS[p].name}
                    </Button>
                  ))}
              </div>
              <MutationStatus m={connect} />
            </Step>
            {!hasDiscord ? (
              <Step n={7} title="Past messages" optional done summary={slackOnly ? 'Slack reads past messages too slowly to import them.' : "Telegram doesn't let bots read past messages."}>
                <p className="text-sm text-fg-3">
                  {slackOnly
                    ? 'Slack lets apps outside its app directory read 15 past messages a minute, too slow to import a month, so the bot starts from when you added it.'
                    : 'Telegram doesn’t let bots read messages from before they joined, so the bot starts from when you added it.'}
                </p>
              </Step>
            ) : (
              <Step n={7} title={`Import the last 30 days`} optional live={setup.live} done={setup.imported} summary={`Imported ${formatDate(ws.data.settings.historyImportedAt)}.`}>
                <p className="text-sm text-fg-3">
                  Reads recent messages in your Read channels to find open questions, bug reports and what your team already explained. Nothing is posted in your community; you get one summary in the Inbox.
                </p>
                {!setup.reads && <p className="text-sm">Pick Read channels first (step 3).</p>}
                <Button
                  className="self-start"
                  disabled={importer.pending || !setup.reads}
                  onClick={() => void importer.run(() => api(`/w/${ws.wsId}/import`, { method: 'POST' }), 'Importing. The summary appears in the Inbox when it finishes.').then(reload)}
                >
                  Import history
                </Button>
                <MutationStatus m={importer} />
              </Step>
            )}
          </ol>
        </>
      )}
    </div>
  );
}

/**
 * One setup step. Finished steps fold up to their one-line summary; click to open them again.
 * Optional steps also start folded once the bot is live, so a working bot doesn't look unfinished.
 */
function Step({ n, title, done, optional, live, summary, children }: { n: number; title: string; done: boolean; optional?: boolean; live?: boolean; summary?: string; children: ReactNode }) {
  const item = useRef<HTMLLIElement>(null);
  const wasDone = useRef(done);
  // A step folds up when it's finished, taking the focused button with it: move focus to the next step.
  useEffect(() => {
    const li = item.current;
    if (done && !wasDone.current && li && (li.contains(document.activeElement) || document.activeElement === document.body)) {
      li.nextElementSibling?.querySelector<HTMLElement>('summary')?.focus();
    }
    wasDone.current = done;
  }, [done]);

  return (
    <li ref={item}>
      <details open={!done && !(optional && live)} className="card group">
        <summary className="no-chevron flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl p-4 hover:bg-surface-2/60 sm:px-5">
          <span
            aria-hidden
            className={cn('grid size-6 shrink-0 place-items-center rounded-full font-mono text-xs font-semibold', done ? 'bg-success text-on-accent' : 'border border-border-strong text-fg-3')}
          >
            {done ? <Check className="size-3.5" strokeWidth={3} /> : n}
          </span>
          <span className="text-sm font-semibold text-fg">{title}</span>
          <span className="sr-only">{done ? '(done)' : '(to do)'}</span>
          {optional && !done && <Badge variant="outline">Optional</Badge>}
          {done && summary && <span className="min-w-0 truncate text-sm text-fg-3">{summary}</span>}
        </summary>
        <div className="flex flex-col gap-3 px-4 pb-5 sm:pr-5 sm:pl-14">{children}</div>
      </details>
    </li>
  );
}

/** Why a tracker connection didn't finish, by the status Composio returned (only known ones, so a link can't show its own words). */
const CONNECT_ERRORS: Record<string, string> = {
  failed: 'The connection didn’t finish. Try again.',
  expired: 'The sign-in took too long and expired. Try again.',
  inactive: 'The connection was turned off. Connect again.',
  initiated: 'The sign-in wasn’t finished. Try again and approve access.',
  initializing: 'The sign-in wasn’t finished. Try again and approve access.',
};

/** Shows the outcome of the tracker sign-in round trip (?connected=linear or ?connect=failed). */
function ConnectResult({ chosen }: { chosen: boolean }) {
  const params = useSearchParams();
  const connected = params.get('connected');
  const failed = params.get('connect');
  if (connected && !chosen) return <Notice>{isTracker(connected) ? TRACKERS[connected].name : 'Tracker'} connected. Choose where new issues go in step 6.</Notice>;
  if (failed) return <ErrorMessage>{Object.hasOwn(CONNECT_ERRORS, failed) ? CONNECT_ERRORS[failed] : 'The connection didn’t finish. Try again.'}</ErrorMessage>;
  return null;
}

function linksToText(links: Profile['links']): string {
  return links.map((l) => `${l.label} | ${l.url}`).join('\n');
}

/**
 * "label | https://…" lines; a bare address is its own label. Only the first "|" separates, so an
 * address may contain one. A line whose address isn't a single web address is reported on save.
 */
function textToLinks(text: string): Profile['links'] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const bar = line.indexOf('|');
      if (bar < 0 || /^https?:\/\//i.test(line)) return { label: line.replace(/^https?:\/\//, ''), url: line };
      return { label: line.slice(0, bar).trim(), url: line.slice(bar + 1).trim() };
    });
}

/** The most key links a summary keeps, as the API does. */
const MAX_LINKS = 12;

// Limits match profileBody in server/src/api/app.ts.
const PROFILE_FIELDS: { id: 'name' | 'oneLiner' | 'audience' | 'pricing' | 'tone' | 'extra'; label: string; max: number; long?: boolean }[] = [
  { id: 'name', label: 'Product name', max: 120 },
  { id: 'oneLiner', label: 'What it does, in one line', max: 400 },
  { id: 'audience', label: 'Who it is for', max: 400 },
  { id: 'pricing', label: 'Pricing', max: 1_000, long: true },
  { id: 'tone', label: 'How the bot should sound', max: 300 },
  { id: 'extra', label: 'Anything else the bot should know', max: 3_000, long: true },
];

function ProfileForm({ wsId, profile, onSaved }: { wsId: string; profile: Profile | null; onSaved: () => void }) {
  const [values, setValues] = useState(() => ({
    name: profile?.name ?? '',
    oneLiner: profile?.oneLiner ?? '',
    audience: profile?.audience ?? '',
    pricing: profile?.pricing ?? '',
    tone: profile?.tone ?? '',
    extra: profile?.extra ?? '',
  }));
  const [links, setLinks] = useState(() => linksToText(profile?.links ?? []));
  const save = useMutation();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = textToLinks(links);
    const broken = parsed.find((l) => !/^https?:\/\/\S+$/.test(l.url));
    if (broken) return save.fail(`Key links: “${broken.label || broken.url}” needs one web address starting with https://, after the “|”.`);
    if (parsed.length > MAX_LINKS) return save.fail(`Key links: at most ${MAX_LINKS}. Remove ${parsed.length - MAX_LINKS}.`);
    const ok = await save.run(() => api(`/w/${wsId}/profile`, { method: 'PUT', body: { ...values, links: parsed } }), 'Summary saved.');
    if (ok) onSaved();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-3">
      {!profile?.draftedAt && !profile?.editedAt && <p className="text-sm text-fg-3">No draft yet. It appears a minute after your docs are added, or fill it in now.</p>}
      {PROFILE_FIELDS.map((f) => (
        <div key={f.id} className="flex flex-col gap-1">
          <Label htmlFor={`profile-${f.id}`}>{f.label}</Label>
          {f.long ? (
            <>
              <Textarea id={`profile-${f.id}`} maxLength={f.max} value={values[f.id]} onChange={(e) => setValues({ ...values, [f.id]: e.target.value })} aria-describedby={`profile-${f.id}-count`} />
              <CharCount id={`profile-${f.id}-count`} length={values[f.id].length} max={f.max} />
            </>
          ) : (
            <Input id={`profile-${f.id}`} maxLength={f.max} value={values[f.id]} onChange={(e) => setValues({ ...values, [f.id]: e.target.value })} />
          )}
        </div>
      ))}
      <div className="flex flex-col gap-1">
        <Label htmlFor="profile-links">Key links, one per line as “label | link”</Label>
        <Textarea id="profile-links" value={links} onChange={(e) => setLinks(e.target.value)} placeholder="Docs | https://docs.example.com" />
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" mutation={save}>
          Save summary
        </Button>
        <MutationStatus m={save} />
      </div>
    </form>
  );
}
