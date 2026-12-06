'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Landing } from '@/components/landing';
import { PageHeader } from '@/components/page-header';
import { LinkSignInButton } from '@/components/sign-in';
import { Empty, ErrorMessage, Loading, Notice } from '@/components/states';
import { SlackInstall } from '@/components/slack-install';
import { TelegramSetup } from '@/components/telegram-setup';
import { UrlNotices } from '@/components/url-notices';
import { hasOwnQuery } from '@/lib/analytics';
import { signOut } from '@/lib/auth-client';
import { brand, platformName, signInName } from '@/lib/brand';
import { lastWorkspaceId } from '@/lib/paths';
import type { ConnectedCommunity, Me } from '@/lib/types';
import { useApi } from '@/lib/use-api';

/** Each permission in the bot invite and why. Matches inviteUrl in server/src/api/app.ts. */
const PERMISSIONS: [string, string][] = [
  ['View Channels, Read Message History', 'to read questions and feedback in the channels you pick, and messages that @mention it'],
  ['Send Messages, Send Messages in Threads, Create Public Threads', 'to answer in a thread under the question'],
  ['Embed Links', 'to show approval cards with buttons'],
  ['Manage Channels', `to create one private channel, ${brand.approvalChannel}, for cards that need your OK`],
  ['Manage Threads', 'to reply in an old thread that Discord has archived'],
  ['Change Nickname', 'to use the name you give the bot in this server'],
  ['Add Reactions', 'to mark a bug report or idea with 👀 instead of posting the same thanks again'],
];

/**
 * The signed-in home page: your workspaces, adding the bot somewhere new, and your account. `/`
 * opens a workspace straight away (the one this device had open last, or the first), and its
 * sidebar switches between them; the list shows for none yet, and at `/?all=1`. A page with a message in its address (a sign-in error, "all data
 * deleted") stays, so the message is seen.
 */
export function Home() {
  const me = useApi<Me>('/me');
  const router = useRouter();
  const signedOut = me.status === 401;
  // Read once on arrival: whether this visit asked for the page itself rather than "take me in".
  const [stay, setStay] = useState<boolean | null>(null);
  const [lastId, setLastId] = useState<string | null>(null);
  useEffect(() => {
    setLastId(lastWorkspaceId());
    // Campaign tags come back on the address after sign-up (lib/analytics.ts); they don't ask for this page.
    setStay(hasOwnQuery(window.location.search));
  }, []);
  const first = me.data?.workspaces.find((w) => w.id === lastId) ?? me.data?.workspaces[0] ?? null;
  const opening = Boolean(first) && stay === false;
  // Someone new, on no team yet, goes straight into onboarding (`/start`) instead of an empty list.
  const starting = me.data?.workspaces.length === 0 && me.data.guilds.every((g) => !g.workspaceId) && stay === false;
  useEffect(() => {
    // Setup is the admins' job, in the onboarding wizard; a member opens the workspace either way.
    if (opening && first) router.replace(first.setupDone || first.role !== 'admin' ? `/w/${first.id}` : `/setup/${first.id}`);
    else if (starting) router.replace('/start');
  }, [opening, first, starting, router]);
  const inviteUrl = me.data?.inviteUrl ?? null;
  const reloadMe = me.reload;
  const [adding, setAdding] = useState<string | null>(null);
  const added = adding ? me.data?.guilds.find((g) => g.id === adding && g.workspaceId) : undefined;

  // "Add bot" opens Discord in a new tab. Until the bot shows up, check every few seconds and on return.
  useEffect(() => {
    const onFocus = () => void reloadMe();
    window.addEventListener('focus', onFocus);
    const timer = adding && !added ? setInterval(() => void reloadMe(), 3_000) : null;
    const stop = adding ? setTimeout(() => setAdding(null), 5 * 60_000) : null;
    return () => {
      window.removeEventListener('focus', onFocus);
      if (timer) clearInterval(timer);
      if (stop) clearTimeout(stop);
    };
  }, [reloadMe, adding, added]);

  if (signedOut) {
    return (
      <Landing
        notices={
          <Suspense>
            <UrlNotices />
          </Suspense>
        }
      />
    );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-border bg-bg/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold text-fg">
            <span aria-hidden className="grid size-6 place-items-center rounded-md bg-accent text-[10px] font-bold text-on-accent">
              CM
            </span>
            {brand.productName}
          </Link>
          <nav className="flex items-center gap-1">
            {me.data && (
              <Button variant="ghost" onClick={() => void signOut()}>
                Sign out
              </Button>
            )}
          </nav>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="flex-1 outline-none">
        <Suspense>
          <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 pt-4 empty:hidden sm:px-6">
            <UrlNotices />
          </div>
        </Suspense>
        {((me.loading && !me.data) || (me.data && first && stay !== true)) && (
          <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
            <Loading />
          </div>
        )}
        {me.error && (
          <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
            <ErrorMessage onRetry={() => void me.reload()}>{me.error}</ErrorMessage>
          </div>
        )}

        {me.data && !(first && stay !== true) && (
          <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-10 sm:px-6">
            <PageHeader title="Your workspaces" description={`Signed in as ${me.data.user.name}. Open a workspace, or add the bot to a community.`} />

            <Card>
              <CardHeader>
                <CardTitle>Workspaces</CardTitle>
                <CardDescription>The ones you&apos;re on the team of. Each is one product: its docs, knowledge and cards, for all its Discord, Telegram and Slack communities.</CardDescription>
              </CardHeader>
              <CardContent>
                {me.data.workspaces.length === 0 ? (
                  <Empty title="You're not on a team yet">
                    If a teammate sent you an invite link, open it.{' '}
                    {inviteUrl || me.data.telegramBot || me.data.slackEnabled ? 'To set up your own community, add the bot to it below.' : 'Adding the bot isn’t set up on this server yet.'}
                  </Empty>
                ) : (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {me.data.workspaces.map((w) => (
                      <li key={w.id} className="flex items-center justify-between gap-4 px-3 py-2.5 text-sm">
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-fg">{w.name}</span>
                          <span className="truncate text-xs text-fg-3">{w.platforms.map(platformName).join(' · ')}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          {w.role === 'member' && <Badge variant="outline">Member</Badge>}
                          {w.role === 'admin' && (
                            <Link className="hidden text-xs text-fg-3 hover:text-fg hover:underline sm:inline" href={`/w/${w.id}/settings/communities`}>
                              Add a community
                            </Link>
                          )}
                          {/* Setup is the admins' job; a member opens the workspace either way. */}
                          <OpenLink workspaceId={w.id} setupDone={w.setupDone || w.role !== 'admin'} />
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <StartAnother collapsed={me.data.workspaces.length > 0}>
              {!me.data.user.discordId && inviteUrl && (
                <Card>
                  <CardHeader>
                    <CardTitle>Discord servers</CardTitle>
                    <CardDescription>Connect Discord to see the servers you manage, then add the bot to one.</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <LinkSignInButton provider="discord" size="md">
                      Connect Discord
                    </LinkSignInButton>
                  </CardContent>
                </Card>
              )}
              {me.data.user.discordId && (
                <Card>
                  <CardHeader>
                    <CardTitle>Discord servers</CardTitle>
                    <CardDescription>Servers where you have the Manage Server permission.</CardDescription>
                  </CardHeader>
                  <CardContent>
                    {added?.workspaceId && (
                      <Notice>
                        The bot was added to {added.name}.{' '}
                        <Link className="font-medium text-accent hover:underline" href={`/w/${added.workspaceId}/onboarding`}>
                          Set it up now
                        </Link>
                      </Notice>
                    )}
                    {me.data.guilds.some((g) => !g.workspaceId) && <Permissions />}
                    {me.data.discordError === 'unavailable' && <Empty>Discord didn&apos;t answer, so your servers can&apos;t be shown right now. Reload in a minute.</Empty>}
                    {me.data.discordError === 'expired' && (
                      <Empty
                        action={
                          <LinkSignInButton provider="discord" size="md">
                            Connect Discord again
                          </LinkSignInButton>
                        }
                      >
                        Discord needs you to sign in again before your servers show here.
                      </Empty>
                    )}
                    {!me.data.discordError && me.data.guilds.length === 0 && <Empty>None of your Discord servers let you add bots. You need the Manage Server permission in the server.</Empty>}
                    {me.data.guilds.length > 0 && (
                      <ul className="divide-y divide-border rounded-lg border border-border">
                        {me.data.guilds.map((g) => (
                          <li key={g.id} className="flex items-center justify-between gap-4 px-3 py-2.5 text-sm">
                            <span className="truncate text-fg">{g.name}</span>
                            <GuildAction guild={g} inviteUrl={inviteUrl} waiting={adding === g.id} onAdd={() => setAdding(g.id)} />
                          </li>
                        ))}
                      </ul>
                    )}
                    {inviteUrl && !me.data.discordError && (
                      <p className="mt-3 text-xs text-fg-3">
                        Server not listed? You need the Manage Server permission there.{' '}
                        <a className="text-accent hover:underline" href={inviteUrl} target="_blank" rel="noreferrer">
                          Add the bot to any server
                        </a>
                      </p>
                    )}
                  </CardContent>
                </Card>
              )}

              {(me.data.telegramBot || me.data.telegramGroups.length > 0) && (
                <Card>
                  <CardHeader>
                    <CardTitle>Telegram groups</CardTitle>
                    <CardDescription>Groups you connected, or where you&apos;re the owner or an admin who can add admins.</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <ConnectedList items={me.data.telegramGroups} />
                    {me.data.telegramBot && <TelegramSetup onDone={() => void reloadMe()} />}
                  </CardContent>
                </Card>
              )}

              {(me.data.slackEnabled || me.data.slackWorkspaces.length > 0) && (
                <Card>
                  <CardHeader>
                    <CardTitle>Slack workspaces</CardTitle>
                    <CardDescription>Workspaces where you added the bot, or where you&apos;re an owner or admin.</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <ConnectedList items={me.data.slackWorkspaces} />
                    {me.data.slackEnabled && <SlackInstall />}
                  </CardContent>
                </Card>
              )}
            </StartAnother>

            <Account me={me.data} />
          </div>
        )}
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-6 text-sm text-fg-3 sm:px-6">
          <span>{brand.productName}</span>
          <Link className="hover:text-fg" href="/privacy">
            Privacy
          </Link>
          <Link className="hover:text-fg" href="/terms">
            Terms
          </Link>
          <a className="hover:text-fg" href={`mailto:${brand.contactEmail}`}>
            Contact
          </a>
        </div>
      </footer>
    </div>
  );
}

/**
 * Adding the bot from here starts a new workspace. Someone who already has one adds communities to
 * it from its Settings, so starting another product waits behind a click.
 */
function StartAnother({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
  if (!collapsed) return children;
  return (
    <details>
      <summary className="w-fit py-1 text-sm font-medium text-fg-2 hover:text-fg pointer-coarse:py-3">Start another product</summary>
      <div className="mt-4 flex flex-col gap-6">
        <p className="max-w-[72ch] text-sm text-fg-3">
          Adding the bot here starts a new workspace, with its own docs, knowledge and tracker. To add Discord, Telegram or Slack to a workspace you already have, open it and go to Settings, then Communities.
        </p>
        {children}
      </div>
    </details>
  );
}

function Permissions() {
  return (
    <details className="mb-4 rounded-lg border border-border bg-surface-2/50 p-3 text-sm">
      <summary className="font-medium text-fg">What the bot will ask Discord for, and why</summary>
      <ul className="mt-2 flex flex-col gap-1 text-fg-2">
        {PERMISSIONS.map(([names, why]) => (
          <li key={names}>
            <strong>{names}</strong>: {why}.
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Telegram groups or Slack workspaces the person manages. They open from Workspaces above. */
function ConnectedList({ items }: { items: ConnectedCommunity[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {items.map((c) => (
        <li key={c.id} className="flex items-center justify-between gap-4 px-3 py-2.5 text-sm">
          <span className="min-w-0 truncate text-fg">
            {c.name}
            {c.workspaceName !== c.name && <span className="text-fg-3"> (in {c.workspaceName})</span>}
          </span>
          <AddedStatus canOpen={c.canOpen} />
        </li>
      ))}
    </ul>
  );
}

/** The bot is in this community. Someone on its workspace's team opens it from Workspaces; anyone else needs an invite. */
function AddedStatus({ canOpen }: { canOpen: boolean }) {
  return <span className="shrink-0 text-xs text-fg-3">{canOpen ? 'Added' : 'Added. Ask its team for an invite'}</span>;
}

/** The ways this person can sign in, and the ones they can still add. */
function Account({ me }: { me: Me }) {
  const ways = me.user.signIns.map(signInName);
  const addGoogle = me.googleEnabled && !me.user.signIns.includes('google');
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your account</CardTitle>
        <CardDescription>
          {ways.length ? `You sign in with ${ways.join(', ')}.` : 'Signed in.'}
          {me.user.email && ` Email: ${me.user.email}.`}
        </CardDescription>
      </CardHeader>
      {(addGoogle || !me.user.discordId) && (
        <CardContent className="flex flex-col gap-2 text-sm text-fg-2">
          {addGoogle && (
            <p className="flex flex-wrap items-center justify-between gap-2">
              <span>Sign in with Google next time, on any device.</span>
              <LinkSignInButton provider="google">Add Google</LinkSignInButton>
            </p>
          )}
          {!me.user.discordId && (
            <p className="flex flex-wrap items-center justify-between gap-2">
              <span>Connect Discord to add the bot to your server, or so the bot knows your messages there are the team&apos;s.</span>
              <LinkSignInButton provider="discord">Connect Discord</LinkSignInButton>
            </p>
          )}
        </CardContent>
      )}
    </Card>
  );
}

function OpenLink({ workspaceId, setupDone }: { workspaceId: string; setupDone: boolean }) {
  return (
    <Link className="press inline-flex h-7 shrink-0 items-center rounded-md border border-border-strong bg-surface px-2.5 text-xs font-medium text-fg shadow-xs hover:bg-surface-2 pointer-coarse:h-10 pointer-coarse:px-4" href={`/w/${workspaceId}${setupDone ? '' : '/onboarding'}`}>
      {setupDone ? 'Open' : 'Finish setup'}
    </Link>
  );
}

function GuildAction({ guild, inviteUrl, waiting, onAdd }: { guild: Me['guilds'][number]; inviteUrl: string | null; waiting: boolean; onAdd: () => void }) {
  if (guild.workspaceId) return <AddedStatus canOpen={guild.canOpen} />;
  if (inviteUrl) {
    return (
      <span className="flex flex-col items-end gap-1">
        <a className="press inline-flex h-7 items-center rounded-md bg-accent px-2.5 text-xs font-medium text-on-accent hover:bg-accent-hover" href={`${inviteUrl}&guild_id=${encodeURIComponent(guild.id)}`} target="_blank" rel="noreferrer" onClick={onAdd}>
          {waiting ? 'Open Discord again' : 'Add bot'}
        </a>
        {waiting && (
          <span role="status" className="text-xs text-fg-3">
            Finish in the Discord tab. This page updates by itself.
          </span>
        )}
      </span>
    );
  }
  return <span className="text-fg-3">Bot invite not configured</span>;
}
