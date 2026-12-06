'use client';

import { useRouter } from 'next/navigation';
import { CheckCircle2, Crown, Link2, UserMinus, XCircle } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { platformName, signInName } from '@/lib/brand';
import type { People as PeopleData, Platform, PublicConfig, Role } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { useMutation } from '@/lib/use-mutation';
import { cn, formatDay, formatTime, initialOf } from '@/lib/utils';
import { MutationStatus } from './mutation-status';
import { LinkSignInButton, ProviderLogo } from './sign-in';
import { ErrorMessage, SettingsSkeleton } from './states';
import { SettingsCard } from './settings/card';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { CardList, CardRow, RowBanner } from './ui/card-list';
import { FieldMenu } from './ui/field-menu';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { RowMenu } from './ui/row-menu';
import { Tooltip } from './ui/tooltip';

/**
 * The team list: who can open this workspace. Admins invite people with a single-use link,
 * emailed or copied, change roles and remove people; anyone can leave. Chat permissions don't add
 * anyone here, but a person here who links their chat account counts as team in that chat.
 * Laid out like Dub's people page: a list of rows with the role and a "⋯" menu, the invite form
 * as its own card, and the links not used yet as a second list.
 */
export function People({ wsId, isAdmin, platforms, onRoleChanged }: { wsId: string; isAdmin: boolean; platforms: Platform[]; onRoleChanged: () => void }) {
  const people = useApi<PeopleData>(`/w/${wsId}/people`);
  const reload = () => void people.reload();

  if (people.error && !people.data) return <ErrorMessage onRetry={reload}>{people.error}</ErrorMessage>;
  if (!people.data) return <SettingsSkeleton rows={2} />;
  const { you, ownerId, members, invites, canEmail } = people.data;
  // Chat accounts you could link here, so the bot knows your messages in this workspace's communities are the team's. Telegram links through its own setup.
  const signIns = members.find((m) => m.userId === you)?.signIns ?? [];
  const linkable = platforms.filter((p): p is 'discord' | 'slack' => p === 'discord' || p === 'slack');
  const admins = members.filter((m) => m.role === 'admin').length;

  return (
    <>
      <SettingsCard id="people" flush title="People" description={`Who can open this dashboard: ${count(members.length, 'person', 'people')}, ${count(admins, 'admin')}. Admins change the setup and invite people; members answer questions, approve cards and teach the bot.`}>
        {linkable.length > 0 && <ChatAccounts wsId={wsId} platforms={linkable} linked={signIns} />}
        <CardList label="People">
          {members.map((m) => (
            <MemberRow
              key={m.userId}
              wsId={wsId}
              member={m}
              isYou={m.userId === you}
              isOwner={m.userId === ownerId}
              youOwn={you === ownerId}
              isAdmin={isAdmin}
              onChanged={() => {
                reload();
                // Your own role decides what the rest of the dashboard shows.
                if (m.userId === you) onRoleChanged();
              }}
            />
          ))}
        </CardList>
      </SettingsCard>
      {isAdmin && <InviteCard wsId={wsId} canEmail={canEmail} onChanged={reload} />}
      {isAdmin && invites.length > 0 && <Invites wsId={wsId} invites={invites} onChanged={reload} />}
    </>
  );
}

/**
 * Your own chat accounts, one tile each with the platform's logo, after Dub's integration cards:
 * the name, whether it's linked, and Connect when it isn't. A linked account makes your messages
 * there the team's, so the bot learns from them and doesn't answer them.
 */
function ChatAccounts({ wsId, platforms, linked }: { wsId: string; platforms: ('discord' | 'slack')[]; linked: string[] }) {
  return (
    <section aria-labelledby="chat-accounts" className="flex flex-col gap-2.5 border-b border-border px-4 py-3.5">
      <div className="flex flex-col gap-0.5">
        <h3 id="chat-accounts" className="text-sm font-medium text-fg">
          Your chat accounts
        </h3>
        <p className="text-xs text-fg-3">Linked, your messages there count as the team&apos;s: the bot learns from them and doesn&apos;t answer them.</p>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-2">
        {platforms.map((p) => {
          const done = linked.includes(p);
          return (
            <li key={p} className="flex min-h-12 items-center gap-3 rounded-xl bg-surface py-2 pr-2 pl-2.5 shadow-[0_0_0_1px_var(--border),0_1px_2px_var(--drop-card)]">
              <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2">
                <ProviderLogo provider={p} className="size-[18px]" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium text-fg">{platformName(p)}</span>
                <span className={cn('text-xs', done ? 'text-success' : 'text-fg-3')}>{done ? 'Linked' : 'Not linked yet'}</span>
              </span>
              {done ? (
                <CheckCircle2 className="mr-1.5 size-4 shrink-0 text-success" aria-hidden />
              ) : (
                <LinkSignInButton provider={p} callbackURL={`/w/${wsId}/settings`}>
                  Connect
                </LinkSignInButton>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function MemberRow({
  wsId,
  member,
  isYou,
  isOwner,
  youOwn,
  isAdmin,
  onChanged,
}: {
  wsId: string;
  member: PeopleData['members'][number];
  isYou: boolean;
  /** This row is the owner's: nobody can change their role or remove them. */
  isOwner: boolean;
  /** The person looking owns the workspace, so they can hand it to another admin. */
  youOwn: boolean;
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const change = useMutation();
  const [confirming, setConfirming] = useState<'remove' | 'owner' | null>(null);
  const router = useRouter();
  const canRemove = !isOwner && (isAdmin || isYou);

  async function setRole(role: Role) {
    const ok = await change.run(() => api(`/w/${wsId}/people/${member.userId}`, { method: 'PATCH', body: { role } }), role === 'admin' ? `${member.name} is now an admin.` : `${member.name} is now a member.`);
    if (ok) onChanged();
  }

  async function makeOwner() {
    const ok = await change.run(() => api(`/w/${wsId}/owner`, { method: 'POST', body: { userId: member.userId } }), `${member.name} is now the owner. You're still an admin.`);
    if (!ok) return;
    setConfirming(null);
    onChanged();
  }

  async function remove() {
    const ok = await change.run(() => api(`/w/${wsId}/people/${member.userId}`, { method: 'DELETE' }), isYou ? 'You left the workspace.' : `${member.name} was removed.`);
    if (!ok) return;
    if (isYou) router.push('/');
    else onChanged();
  }

  // The owner's role is fixed: they step down by making another admin the owner.
  let role: ReactNode;
  if (isOwner)
    role = (
      <Tooltip label={isYou ? 'Nobody can remove you or change your role. To step down or leave, make another admin the owner.' : 'Nobody can remove the owner or change their role.'}>
        <Badge variant="outline" tabIndex={0}>
          <Crown className="size-3 text-warning" aria-hidden /> Owner
        </Badge>
      </Tooltip>
    );
  else if (isAdmin)
    role = (
      <FieldMenu
        label={`Role of ${member.name}`}
        value={member.role}
        align="end"
        options={[
          { id: 'admin', label: 'Admin' },
          { id: 'member', label: 'Member' },
        ]}
        onChange={(next) => void setRole(next as Role)}
      />
    );
  else role = <Badge variant="outline">{member.role === 'admin' ? 'Admin' : 'Member'}</Badge>;

  let banner: ReactNode;
  if (confirming === 'owner')
    banner = (
      <RowBanner
        icon={Crown}
        action={
          <>
            <Button size="sm" loading={change.pending} onClick={() => void makeOwner()}>
              Make {member.name} the owner
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
          </>
        }
      >
        Make {member.name} the owner? Only they can then delete all data or change who owns it, and they can change your role or remove you. You stay an admin.
      </RowBanner>
    );
  else if (confirming === 'remove')
    banner = (
      <RowBanner
        tone="danger"
        icon={UserMinus}
        action={
          <>
            <Button variant="destructive" size="sm" loading={change.pending} onClick={() => void remove()}>
              {isYou ? 'Leave' : `Remove ${member.name}`}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
          </>
        }
      >
        {isYou ? "Leave this workspace? You'll need a new invite to come back." : `Remove ${member.name}? They can't open this workspace any more. What they did stays.`}
      </RowBanner>
    );

  return (
    <CardRow
      icon={<span className="text-xs font-semibold">{initialOf(member.name)}</span>}
      iconClassName={isYou ? 'bg-accent-soft text-accent' : undefined}
      title={
        <span title={member.name}>
          {member.name}
          {isYou && <span className="font-normal text-fg-3"> (you)</span>}
        </span>
      }
      details={
        <>
          {member.email && <span className="truncate">{member.email}</span>}
          {member.signIns.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              Signs in with
              {member.signIns.map((p) => (
                <span key={p} title={signInName(p)} className="grid size-5 place-items-center rounded-[5px] bg-surface-2">
                  <ProviderLogo provider={p} className="size-3" />
                  <span className="sr-only">{signInName(p)}</span>
                </span>
              ))}
            </span>
          )}
        </>
      }
      meta={role}
      banner={banner}
      actions={
        <RowMenu
          label={`Actions for ${member.name}`}
          groups={[
            [{ label: 'Make the owner…', icon: Crown, onSelect: () => setConfirming('owner'), hidden: !(youOwn && !isYou && member.role === 'admin') }],
            [{ label: isYou ? 'Leave the workspace…' : 'Remove…', icon: UserMinus, danger: true, onSelect: () => setConfirming('remove'), hidden: !canRemove }],
          ]}
        />
      }
      footer={<MutationStatus m={change} />}
    />
  );
}

interface InviteResult {
  url: string;
  emailed: boolean;
  emailError: string | null;
}

/** The invite form, as one of Dub's setting cards: the fields, then help and the button in the strip. */
function InviteCard({ wsId, canEmail, onChanged }: { wsId: string; canEmail: boolean; onChanged: () => void }) {
  const make = useMutation();
  const [role, setRole] = useState<Role>('member');
  const [email, setEmail] = useState('');
  const [made, setMade] = useState<InviteResult | null>(null);
  const [copied, setCopied] = useState(false);
  const sending = canEmail && email.trim() !== '';
  const config = useApi<PublicConfig>('/config');
  const ways = config.data ? signInWays(config.data) : null;

  async function onMake(e: FormEvent) {
    e.preventDefault();
    setMade(null);
    setCopied(false);
    const to = email.trim();
    const res = await make.run(
      () => api<InviteResult>(`/w/${wsId}/invites`, { method: 'POST', body: { role, ...(sending ? { email: to } : {}) } }),
      (r) => (r.emailed ? `Invite sent to ${to}.` : ''),
    );
    if (!res) return;
    setMade(res);
    if (res.emailed) setEmail('');
    onChanged();
  }
  const link = made?.url ?? null;

  async function onCopy() {
    if (!link) return;
    await navigator.clipboard.writeText(link).catch(() => undefined);
    setCopied(true);
  }

  return (
    <SettingsCard
      title="Invite someone"
      description="Being an admin in Discord, Slack or Telegram doesn't get anyone in without an invite."
      help={<MutationStatus m={make} fallback={canEmail ? 'Leave the email empty to only get the link.' : "Email isn't set up on this server, so send the link yourself."} />}
      action={
        <Button type="submit" mutation={make} doneLabel="Created">
          {sending ? 'Send invite' : 'Create invite link'}
        </Button>
      }
      onSubmit={(e) => void onMake(e)}
    >
      <div className="flex flex-wrap items-start gap-4">
        {canEmail && (
          <div className="flex min-w-56 flex-1 flex-col gap-1.5">
            <Label htmlFor="invite-email">Email (optional)</Label>
            <Input id="invite-email" type="email" autoComplete="off" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <span id="invite-role-label" className="text-sm font-medium text-fg">
            Role
          </span>
          <FieldMenu
            label="Role"
            value={role}
            options={[
              { id: 'member', label: 'Member' },
              { id: 'admin', label: 'Admin' },
            ]}
            onChange={(next) => setRole(next as Role)}
          />
          <span className="text-xs text-fg-3">{role === 'member' ? 'Answers questions, approves cards, teaches the bot.' : 'Also changes the setup and invites people.'}</span>
        </div>
      </div>
      {made?.emailError && <ErrorMessage>{made.emailError}</ErrorMessage>}
      {link && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="invite-link">{made?.emailed ? 'Or send this link yourself' : 'Send this link to one person'}</Label>
          <div className="flex gap-2">
            <Input id="invite-link" readOnly value={link} onFocus={(e) => e.target.select()} className="font-mono text-xs" />
            <Button variant="outline" onClick={() => void onCopy()}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <p className="text-xs text-fg-3">
            It works once, for 7 days.{ways ? ` They can sign in with ${ways}.` : ''} You won&apos;t see this link again.
          </p>
        </div>
      )}
    </SettingsCard>
  );
}

/** Invite links nobody has used yet, each with a way to cancel it. */
function Invites({ wsId, invites, onChanged }: { wsId: string; invites: PeopleData['invites']; onChanged: () => void }) {
  const revoke = useMutation();

  async function onRevoke(id: string) {
    const ok = await revoke.run(() => api(`/w/${wsId}/invites/${id}`, { method: 'DELETE' }), 'Invite cancelled. The link no longer works.');
    if (ok) onChanged();
  }

  return (
    <SettingsCard flush title="Invite links not used yet" description={`${count(invites.length, 'link')}. Each works once, for 7 days.`} help={<MutationStatus m={revoke} fallback="Cancelling one stops the link working." />}>
      <CardList label="Invite links not used yet">
        {invites.map((i) => (
          <CardRow
            key={i.id}
            icon={<Link2 aria-hidden />}
            title={`${i.role === 'admin' ? 'Admin' : 'Member'} invite${i.email ? ` to ${i.email}` : ''}`}
            details={
              <>
                <span>
                  Made{i.createdByName ? ` by ${i.createdByName}` : ''} on {formatTime(i.createdAt)}
                </span>
                <span aria-hidden>·</span>
                <span>works until {formatDay(i.expiresAt)}</span>
              </>
            }
            actions={<RowMenu label="Invite actions" groups={[[{ label: 'Cancel invite', icon: XCircle, danger: true, onSelect: () => void onRevoke(i.id) }]]} />}
          />
        ))}
      </CardList>
    </SettingsCard>
  );
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "Google, Discord or Telegram": the sign-ins this server offers. */
function signInWays(config: PublicConfig): string {
  const names = [config.google && 'Google', config.discord && 'Discord', config.slack && 'Slack', config.telegram && 'Telegram'].filter(Boolean) as string[];
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : (names[0] ?? '');
}
