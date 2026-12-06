'use client';

import { AlertTriangle, ArrowRight, CheckCircle2, ExternalLink, Hash, RefreshCw, Star, Unplug } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { AreasSection } from '@/components/areas';
import { BotProfileForm } from '@/components/bot-profile';
import { ChannelPicker } from '@/components/channel-picker';
import { CommunityTypePicker } from '@/components/community-type-picker';
import { liveRuleText } from '@/components/connection-editor';
import { DiscordAdd } from '@/components/discord-add';
import { BrandLogo, type Brand } from '@/components/landing/brand-logo';
import { MutationStatus } from '@/components/mutation-status';
import { People } from '@/components/people';
import { SlackInstall } from '@/components/slack-install';
import { Empty, Loading } from '@/components/states';
import { TeamMembers } from '@/components/team-members';
import { TelegramSetup } from '@/components/telegram-setup';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CardList, CardRow, RowBanner } from '@/components/ui/card-list';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Icon } from '@/components/ui/icon';
import { Modal } from '@/components/ui/modal';
import { RowMenu } from '@/components/ui/row-menu';
import { api } from '@/lib/api';
import { approvalPlace, platformName } from '@/lib/brand';
import { destinationName, TRACKERS } from '@/lib/trackers';
import type { CommunitySummary, Connection, Settings } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { useMutation } from '@/lib/use-mutation';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';
import { LinkRow, SettingRow, SettingsCard, SwitchRow } from './card';

/* ---------- Team ---------- */

export function TeamSettings() {
  const ws = useWorkspace();
  if (!ws.data) return null;
  const data = ws.data;
  const reload = () => void ws.reload();
  const isAdmin = data.role === 'admin';
  const discord = data.communities.find((c) => c.platform === 'discord' && c.status !== 'removed');
  const slacks = data.communities.filter((c) => c.platform === 'slack' && c.status !== 'removed');
  return (
    <>
      <People wsId={ws.wsId} isAdmin={isAdmin} platforms={[...new Set(data.communities.filter((c) => c.status !== 'removed' && (c.platform !== 'slack' || data.slackEnabled)).map((c) => c.platform))]} onRoleChanged={reload} />
      {isAdmin && discord && <TeamRolesCard wsId={ws.wsId} communityId={discord.id} settings={data.settings} onSaved={reload} />}
      {isAdmin &&
        slacks.map((c, i) => (
          <SettingsCard key={c.id} id={i === 0 ? 'team' : undefined} title={`Your team in ${c.name} (Slack)`} logo={<BrandLogo brand="slack" />} description="Slack has no roles, so pick who's on your team: the bot learns from what they say and never answers them.">
            <TeamMembers wsId={ws.wsId} communityId={c.id} picked={data.settings.teamUserIds} onSaved={reload} />
          </SettingsCard>
        ))}
    </>
  );
}

/** "123, 456" → ["123", "456"]. */
function parseIds(text: string): string[] {
  return text
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

function TeamRolesCard({ wsId, communityId, settings, onSaved }: { wsId: string; communityId: string; settings: Settings; onSaved: () => void }) {
  const [roles, setRoles] = useState(settings.teamRoleIds.join(', '));
  const save = useMutation();
  const teamRoleIds = parseIds(roles);
  const changed = teamRoleIds.join(',') !== settings.teamRoleIds.join(',');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const ok = await save.run(() => api(`/w/${wsId}/settings`, { method: 'PATCH', body: { teamRoleIds } }), 'Team roles saved.');
    if (ok) onSaved();
  }

  return (
    <SettingsCard
      id="team-roles"
      title="Your team in Discord"
      logo={<BrandLogo brand="discord" />}
      description="People with these roles count as your team: the bot learns from what they say and never answers them."
      help={<MutationStatus m={save} fallback="Members with Manage Server always count. In Telegram, every group admin counts." />}
      action={
        <Button type="submit" mutation={save} disabled={!changed}>
          Save
        </Button>
      }
      onSubmit={(e) => void onSubmit(e)}
    >
      <TeamRoles wsId={wsId} communityId={communityId} value={roles} onChange={setRoles} />
    </SettingsCard>
  );
}

/** Team roles, picked from the server's roles. Typing role IDs stays possible when Discord can't list them. */
function TeamRoles({ wsId, communityId, value, onChange }: { wsId: string; communityId: string; value: string; onChange: (value: string) => void }) {
  const roles = useApi<{ roles: { id: string; name: string }[] }>(`/w/${wsId}/communities/${communityId}/roles`);
  const picked = parseIds(value);
  const unknown = roles.data ? picked.filter((id) => !roles.data!.roles.some((r) => r.id === id)) : [];
  const toggle = (id: string) => onChange((picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]).join(', '));

  if (roles.error || roles.data?.roles.length === 0) {
    return (
      <div className="flex max-w-md flex-col gap-1.5">
        <Label htmlFor="team-roles">Team roles (Discord role IDs)</Label>
        <Input id="team-roles" value={value} onChange={(e) => onChange(e.target.value)} placeholder="123456789012345678, 234567890123456789" />
        <p className="text-xs text-fg-3">
          {roles.error ? `The roles couldn't be loaded, so type their IDs instead (${roles.error}). ` : ''}To get a role&apos;s ID, turn on Developer Mode in Discord, right-click the role and choose Copy Role ID. Separate several with commas.
        </p>
      </div>
    );
  }
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="sr-only">Team roles (Discord)</legend>
      {!roles.data && <Loading rows={2} />}
      {roles.data && (
        <div className="flex flex-wrap gap-1.5">
          {roles.data.roles.map((r) => (
            <label
              key={r.id}
              className={cn(
                'press flex h-8 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent pointer-coarse:h-10',
                picked.includes(r.id) ? 'border-accent/40 bg-accent-soft font-medium text-accent' : 'border-border-strong bg-surface text-fg-2 hover:bg-surface-2',
              )}
            >
              <input type="checkbox" className="sr-only" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
              {picked.includes(r.id) && <CheckCircle2 className="size-3.5" aria-hidden />}
              {r.name}
            </label>
          ))}
          {unknown.map((id) => (
            <label key={id} className="flex h-8 cursor-pointer items-center gap-2 rounded-full border border-border px-3 text-sm text-fg-3 pointer-coarse:h-10">
              <input type="checkbox" className="size-3.5" checked onChange={() => toggle(id)} />
              Deleted role <span className="font-mono text-xs">{id}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/* ---------- Communities ---------- */

/** How a community is doing, as a badge and, when something's wrong, what to do. */
function communityState(c: CommunitySummary): { label: string; variant: BadgeVariant; fix?: string } {
  if (c.status === 'removed') return { label: 'Bot removed', variant: 'secondary' };
  if (c.status === 'reconnect_needed') return { label: 'Paused', variant: 'destructive', fix: "Slack took the bot's access away. Add it to Slack again to pick up where it left off." };
  if (c.status === 'over_plan') return { label: 'Paused', variant: 'warning', fix: 'Your plan includes fewer communities, so the bot isn’t reading this one. Move to a bigger plan in Settings, Billing, or remove another community.' };
  if (c.platform === 'telegram' && !c.readsAll) return { label: 'Only sees mentions', variant: 'warning', fix: 'Make the bot an admin in the group, or turn off its privacy mode in BotFather and add it again.' };
  return { label: 'Connected', variant: 'success' };
}

export function CommunitiesSettings() {
  const ws = useWorkspace();
  if (!ws.data) return null;
  const data = ws.data;
  const reload = () => void ws.reload();
  const canAdd = data.discordEnabled || data.telegramEnabled || data.slackEnabled;
  return (
    <>
      <SettingsCard id="communities" flush title="Your communities" description="They share your docs, what your team taught the bot, and your issue tracker." help="What your team says in one community's Read channels can be used in answers in the others.">
        <CardList label="Communities">
          {data.communities.map((c) => {
            const state = communityState(c);
            return (
              <CardRow
                key={c.id}
                icon={<BrandLogo brand={c.platform as Brand} className="size-4" />}
                title={c.name}
                muted={c.status === 'removed'}
                details={
                  <>
                    <span>{platformName(c.platform)}</span>
                    {c.platform === 'telegram' && c.status !== 'removed' && (
                      <>
                        <span aria-hidden>·</span>
                        <span>{c.readsAll ? 'Reads every message' : 'Sees only messages that mention it'}</span>
                      </>
                    )}
                  </>
                }
                meta={
                  <Badge variant={state.variant} dot>
                    {state.label}
                  </Badge>
                }
                banner={
                  state.fix ? (
                    <RowBanner tone={c.status === 'reconnect_needed' ? 'danger' : 'warning'} icon={AlertTriangle}>
                      {state.fix}
                    </RowBanner>
                  ) : undefined
                }
                actions={
                  <RowMenu
                    label={`Actions for ${c.name}`}
                    groups={[[{ label: 'Pick its channels', icon: Hash, href: `/w/${ws.wsId}/settings/channels`, hidden: c.status === 'removed' }]]}
                  />
                }
              />
            );
          })}
        </CardList>
      </SettingsCard>
      <SettingsCard title="Add a community" description="Bring another Discord server, Telegram group or Slack workspace into this workspace. It shares everything above.">
        {canAdd ? (
          <div className="flex flex-col gap-5">
            {data.discordEnabled && (
              <div className="flex flex-col gap-2">
                <p className="flex items-center gap-2 text-xs font-medium text-fg-3">
                  <BrandLogo brand="discord" className="size-3.5" /> Discord servers you manage
                </p>
                <DiscordAdd workspaceId={ws.wsId} onDone={reload} />
              </div>
            )}
            {data.telegramEnabled && <TelegramSetup workspaceId={ws.wsId} onDone={reload} />}
            {data.slackEnabled && <SlackInstall workspaceId={ws.wsId} />}
          </div>
        ) : (
          <p className="text-sm text-fg-3">Adding communities isn&apos;t set up on this server.</p>
        )}
      </SettingsCard>
    </>
  );
}

/* ---------- Channels ---------- */

export function ChannelsSettings() {
  const ws = useWorkspace();
  if (!ws.data) return null;
  const type = ws.data.settings.communityType;
  return (
    <>
      <SettingsCard id="channels" title="Channels" description="Read: the bot reads questions, bug reports and requests here. Answer: it may reply here.">
        <ChannelPicker wsId={ws.wsId} settings={ws.data.settings} onSaved={() => void ws.reload()} />
      </SettingsCard>
      <AreasSection
        wsId={ws.wsId}
        readChannelIds={ws.data.settings.readChannelIds}
        always={type === 'course' || type === 'creator'}
        wrap={(children) => (
          <SettingsCard id="areas" title="Areas" description="Keep what the bot learns in some channels, such as paid members or one cohort, inside them. Channels in no area only see what belongs to everyone.">
            {children}
          </SettingsCard>
        )}
      />
    </>
  );
}

/* ---------- Behaviour ---------- */

export function BehaviourSettings() {
  const ws = useWorkspace();
  if (!ws.data) return null;
  const data = ws.data;
  const reload = () => void ws.reload();
  return (
    <>
      <SettingsCard id="community-type" title="What your community is about" description="The bot uses words that fit, asks for the right details when something's wrong, and knows what “done” means for you.">
        <CommunityTypePicker wsId={ws.wsId} settings={data.settings} onSaved={reload} />
      </SettingsCard>
      <AutoPostCard wsId={ws.wsId} settings={data.settings} onSaved={reload} />
    </>
  );
}

/** The bot's name and logo in the Discord server, with a preview of how its replies look. */
export function BotSettings() {
  const ws = useWorkspace();
  if (!ws.data) return null;
  const data = ws.data;
  const hasDiscord = data.communities.some((c) => c.platform === 'discord' && c.status !== 'removed');
  return (
    <SettingsCard id="bot" title="Name and logo" description="How the bot looks when it answers in your Discord server. In Telegram and Slack the bot has one name and logo everywhere, so this applies to Discord only.">
      {hasDiscord ? (
        <BotProfileForm wsId={ws.wsId} settings={data.settings} onSaved={() => void ws.reload()} />
      ) : (
        <Empty compact framed={false} icon="bot" title="Add a Discord server to change this">
          Telegram and Slack show the bot with the same name and logo in every group and workspace.
        </Empty>
      )}
    </SettingsCard>
  );
}

/** Flipping it saves straight away, like the tracker's "file automatically". */
function AutoPostCard({ wsId, settings, onSaved }: { wsId: string; settings: Settings; onSaved: () => void }) {
  const save = useMutation();
  async function onChange(next: boolean) {
    const ok = await save.run(() => api(`/w/${wsId}/settings`, { method: 'PATCH', body: { autoPostShipped: next } }), next ? '“It shipped” replies are posted without asking.' : '“It shipped” replies wait for your OK in the Inbox.');
    if (ok) onSaved();
  }
  return (
    <SettingsCard id="automation" flush title="“It shipped” replies" description="When an issue goes live, the bot tells the people who reported it, in their threads.">
      <SwitchRow id="auto-post" label="Post them without asking me" help={<MutationStatus m={save} fallback="Off: each reply waits for your OK in the Inbox." />} checked={settings.autoPostShipped} disabled={save.pending} onCheckedChange={(next) => void onChange(next)} />
    </SettingsCard>
  );
}

export function TrackersSettings() {
  const ws = useWorkspace();
  if (!ws.data) return null;
  const data = ws.data;
  if (data.connections.length === 0) {
    return (
      <SettingsCard
        id="trackers"
        title="Issue tracker"
        description="Where approved bug reports and requests are filed, and how the bot learns a fix is live."
        help="Without one, approved reports stay in the dashboard."
        action={
          <Link href={`/w/${ws.wsId}/onboarding`} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-sm font-medium text-on-accent hover:bg-accent-hover">
            Connect a tracker <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        }
      />
    );
  }
  return (
    <SettingsCard id="trackers" flush title="Connected trackers" description="Test one if issues stop being filed. Its settings fold out under Settings.">
      <CardList label="Issue trackers">
        {data.connections.map((c) => (
          <ConnectionRow key={c.id} wsId={ws.wsId} connection={c} hasGitHub={data.connections.some((x) => x.provider === 'github')} onSaved={() => void ws.reload()} />
        ))}
      </CardList>
    </SettingsCard>
  );
}

/**
 * One tracker as a row, after Dub's domain cards: the provider and where issues go, whether it
 * files on its own, a Test button and a "⋯" menu. A failed test or a disconnect waiting for a
 * second click shows as a strip on top; how the bot learns a fix is live folds out under Details.
 */
function ConnectionRow({ wsId, connection, hasGitHub, onSaved }: { wsId: string; connection: Connection; hasGitHub: boolean; onSaved: () => void }) {
  const toggle = useMutation();
  const check = useMutation();
  const reconnect = useMutation();
  const disconnect = useMutation();
  const makeDefault = useMutation();
  const [health, setHealth] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [open, setOpen] = useState(false);
  const name = TRACKERS[connection.provider].name;
  const dest = destinationName(connection) ?? 'no destination yet';
  const switchId = `auto-file-${connection.id}`;

  async function onToggle(next: boolean) {
    const ok = await toggle.run(
      () => api(`/w/${wsId}/connections/${connection.id}`, { method: 'PATCH', body: { alwaysCreate: next } }),
      next ? 'New reports will be filed automatically.' : 'New reports will wait for your OK in the Inbox.',
    );
    if (ok) onSaved();
  }

  async function onTest() {
    setHealth(null);
    const res = await check.run(() => api<{ ok: boolean; destinations?: number; error?: string }>(`/w/${wsId}/connections/${connection.id}/test`, { method: 'POST' }), '');
    if (!res) return;
    if (!res.ok) {
      setHealth({ ok: false, text: `${name} didn't answer: ${res.error ?? 'unknown error'}. Reconnect to sign in again.` });
      return;
    }
    setHealth({ ok: true, text: `Working: the bot can file into ${destinationCount(connection.provider, res.destinations)}.` });
  }

  async function onReconnect() {
    const res = await reconnect.run(() => api<{ redirectUrl: string }>(`/w/${wsId}/connect/${connection.provider}`, { method: 'POST', body: { replaces: connection.id } }), 'Opening the sign-in page…');
    if (res) window.location.href = res.redirectUrl;
  }

  async function onDisconnect() {
    const ok = await disconnect.run(() => api(`/w/${wsId}/connections/${connection.id}`, { method: 'DELETE' }), `${name} disconnected.`);
    if (ok) onSaved();
  }

  async function onMakeDefault() {
    const ok = await makeDefault.run(() => api(`/w/${wsId}/connections/${connection.id}`, { method: 'PATCH', body: { isDefault: true } }), 'New issues will go here.');
    if (ok) onSaved();
  }

  let banner: ReactNode;
  if (confirming)
    banner = (
      <RowBanner
        tone="danger"
        icon={Unplug}
        action={
          <>
            <Button variant="destructive" size="sm" loading={disconnect.pending} onClick={() => void onDisconnect()}>
              Disconnect {name}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Keep it
            </Button>
          </>
        }
      >
        Disconnect {name}? New reports wait in the Inbox until you connect a tracker again. Issues already filed stay linked, but the bot stops checking whether they shipped.
      </RowBanner>
    );
  else if (health && !health.ok)
    banner = (
      <RowBanner
        tone="danger"
        icon={AlertTriangle}
        action={
          <Button variant="outline" size="sm" loading={reconnect.pending} onClick={() => void onReconnect()}>
            Reconnect
          </Button>
        }
      >
        {health.text}
      </RowBanner>
    );

  return (
    <CardRow
      id={`tracker-${connection.id}`}
      icon={<BrandLogo brand={connection.provider} className="size-4" />}
      title={
        <span className="flex flex-wrap items-center gap-x-1.5">
          {name} <span className="text-fg-4">→</span> <span className="font-mono text-[13px]">{dest}</span>
        </span>
      }
      details={
        health?.ok ? (
          <span className="flex items-center gap-1 text-success">
            <CheckCircle2 className="size-3" aria-hidden /> {health.text}
          </span>
        ) : (
          <span>{connection.alwaysCreate ? 'Files new reports on its own' : 'Each new report waits for your OK in the Inbox'}</span>
        )
      }
      meta={
        <>
          {connection.isDefault && <Badge variant="default">New issues go here</Badge>}
          <Badge variant={connection.alwaysCreate ? 'success' : 'secondary'} dot>
            {connection.alwaysCreate ? 'Files automatically' : 'Asks first'}
          </Badge>
        </>
      }
      banner={banner}
      expanded={open}
      onToggle={() => setOpen(!open)}
      toggleLabel="Settings"
      actions={
        <>
          <Button variant="outline" size="sm" loading={check.pending} onClick={() => void onTest()}>
            Test
          </Button>
          <RowMenu
            label={`Actions for ${name}`}
            groups={[
              [
                { label: 'Use for new issues', icon: Star, onSelect: () => void onMakeDefault(), hidden: connection.isDefault },
                { label: 'Reconnect', icon: RefreshCw, onSelect: () => void onReconnect() },
              ],
              [{ label: 'Disconnect…', icon: Unplug, danger: true, onSelect: () => setConfirming(true) }],
            ]}
          />
        </>
      }
      footer={
        <>
          <MutationStatus m={check.error ? check : reconnect} />
          <MutationStatus m={makeDefault} />
          <MutationStatus m={toggle} />
          {confirming && <MutationStatus m={disconnect} />}
        </>
      }
    >
      <div className="flex max-w-2xl flex-col gap-4">
        <SwitchRow
          inset={false}
          id={switchId}
          label="File new bug reports and requests automatically"
          help="Off: each one waits for your OK in the Inbox. If an open issue already covers a report, the report is added to it."
          checked={connection.alwaysCreate}
          disabled={toggle.pending}
          onCheckedChange={(next) => void onToggle(next)}
        />
        <p className="text-sm text-fg-3">{liveRuleText(connection, hasGitHub)}</p>
      </div>
    </CardRow>
  );
}

/** "1 team", "3 projects", "1 repository", "3 repositories (or more)": GitHub lists only the first page. */
function destinationCount(provider: Connection['provider'], n = 0): string {
  const { place, places } = TRACKERS[provider];
  if (provider !== 'github') return `${n} ${n === 1 ? place : places}`;
  return n === 1 ? '1 repository' : `${n} repositories (or more)`;
}

/* ---------- Data & privacy ---------- */

export function DataSettings() {
  const ws = useWorkspace();
  if (!ws.data) return null;
  const data = ws.data;
  const ready = data.sources.filter((s) => s.status === 'ready').length;
  const failed = data.sources.filter((s) => s.status === 'error').length;
  return (
    <>
      <SettingsCard id="data" flush title="Your data" description="What the bot keeps, and where to manage it.">
        <span id="docs" className="sr-only" />
        <LinkRow
          href={`/w/${ws.wsId}/memories#docs`}
          action="Manage docs"
          label="Docs"
          help={
            <>
              The docs the bot answers from: {data.sources.length} {data.sources.length === 1 ? 'doc' : 'docs'}, {ready} ready{failed > 0 && <span className="text-danger"> · {failed} failed</span>}. You add and manage them in Knowledge.
            </>
          }
        />
        <LinkRow
          href="/privacy"
          action="Privacy policy"
          icon="external"
          label="What the bot keeps"
          help="Messages from your Read channels, its answers, the facts it learned, feedback and your docs, while it's in your communities. If you remove the bot from one community, what it read there is erased 7 days later; once it's gone from all of them, everything is."
        />
      </SettingsCard>
      {/* With no owner on the team, any admin can delete its data, as before owners. */}
      {data.owner.you || !data.owner.name ? (
        <DeleteAllCard wsId={ws.wsId} guildName={data.workspace.guildName} communities={data.communities.filter((c) => c.status !== 'removed').map((c) => `${c.name} (${platformName(c.platform)})`)} />
      ) : (
        <SettingsCard tone="danger" title="Danger zone" description={`Only the owner, ${data.owner.name}, can delete all of this workspace's data.`} />
      )}
    </>
  );
}

/**
 * Deleting everything, as the calendar design's danger rows: a red button in its row that opens a
 * modal asking for the workspace's name.
 */
function DeleteAllCard({ wsId, guildName, communities }: { wsId: string; guildName: string; communities: string[] }) {
  const [confirm, setConfirm] = useState('');
  const [open, setOpen] = useState(false);
  const del = useMutation();
  const router = useRouter();
  const matches = confirm.trim() === guildName.trim();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const ok = await del.run(() => api(`/w/${wsId}/delete-all`, { method: 'POST', body: { confirm } }), 'All data deleted.');
    if (ok) router.push('/?deleted=1');
  }

  function close() {
    setOpen(false);
    setConfirm('');
  }

  return (
    <SettingsCard tone="danger" flush title="Danger zone" description="It can't be undone.">
      <SettingRow
        id="delete-all"
        stack
        label="Delete all data"
        help={`Deletes everything the bot stored for this workspace: messages, answers, facts, feedback and docs${communities.length > 1 ? `, from all its communities: ${communities.join(', ')}` : ''}. The team list stays.`}
      >
        <Button variant="destructive" onClick={() => setOpen(true)}>
          <Icon name="trash" /> Delete all data…
        </Button>
      </SettingRow>
      <Modal open={open} onClose={close} label="Delete all data" width="sm">
        <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4 p-5">
          <div className="flex flex-col gap-2">
            <h2 className="text-base font-semibold text-fg">Delete all data in {guildName}?</h2>
            <p className="text-sm leading-[1.45] text-fg-3">Messages, answers, facts, feedback and docs are deleted for good. The team list stays.</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="delete-confirm">
              Type <strong>{guildName}</strong> to confirm (capital letters count)
            </Label>
            <Input id="delete-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" autoFocus />
            {confirm.trim() && !matches && <span className="text-xs text-fg-3">Doesn&apos;t match the name yet.</span>}
          </div>
          <MutationStatus m={del} />
          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={del.pending || !matches}>
              Delete all data in this workspace
            </Button>
          </div>
        </form>
      </Modal>
    </SettingsCard>
  );
}
