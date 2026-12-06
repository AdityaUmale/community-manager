'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Suspense } from 'react';
import { MutationStatus } from '@/components/mutation-status';
import { SignInButtons, SignInError } from '@/components/sign-in';
import { ErrorMessage, Loading } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import { signOut } from '@/lib/auth-client';
import { brand } from '@/lib/brand';
import type { InvitePreview, Me, PublicConfig } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { useMutation } from '@/lib/use-mutation';

const ROLE_TEXT = {
  admin: 'As an admin you can change the setup and invite people.',
  member: 'As a member you can answer questions, approve cards and teach the bot.',
};

/** Where an invite link lands: say what it's for, sign in any way, then join with one click. */
export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const path = `/invites/${encodeURIComponent(token)}`;
  const invite = useApi<InvitePreview>(path);
  const me = useApi<Me>('/me');
  const signedOut = me.status === 401;
  const config = useApi<PublicConfig>(signedOut ? '/config' : null);
  const join = useMutation();
  const router = useRouter();

  async function onJoin() {
    const res = await join.run(() => api<{ workspaceId: string }>(`${path}/accept`, { method: 'POST' }), 'Joined. Opening the workspace…');
    if (res) router.push(`/w/${res.workspaceId}`);
  }

  const name = invite.data?.workspaceName ?? 'the workspace';
  // Someone already on the team (they joined with this link, or another) just opens it.
  const already = invite.data && me.data?.workspaces.some((w) => w.id === invite.data?.workspaceId);

  return (
    <main id="main" className="mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center gap-6 px-4 py-16 sm:px-6">
      <Link href="/" className="flex items-center gap-2 self-center text-sm font-semibold text-fg">
        <span aria-hidden className="grid size-6 place-items-center rounded-md bg-accent text-[10px] font-bold text-on-accent">
          CM
        </span>
        {brand.productName}
      </Link>
      <Suspense>
        <SignInError />
      </Suspense>
      {invite.loading && !invite.data && <Loading rows={2} />}
      {invite.error && <ErrorMessage onRetry={invite.status === 404 ? undefined : () => void invite.reload()}>{invite.error}</ErrorMessage>}
      {invite.status === 404 && (
        <Link className="self-center text-sm text-accent hover:underline" href="/">
          Go to the home page
        </Link>
      )}
      {invite.data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Join {name}</CardTitle>
            <CardDescription>
              {invite.data.invitedBy ? `${invite.data.invitedBy} invited you` : 'You were invited'} to the team as {invite.data.role === 'admin' ? 'an admin' : 'a member'}. {ROLE_TEXT[invite.data.role]}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {already ? (
              <>
                <p className="text-sm text-fg-2">You&apos;re on the {name} team already.</p>
                <Link className="press inline-flex h-9 w-fit items-center rounded-md bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover" href={`/w/${invite.data.workspaceId}`}>
                  Open {name}
                </Link>
              </>
            ) : invite.data.state !== 'valid' ? (
              <>
                <ErrorMessage>
                  This invite link {invite.data.state === 'used' ? 'was already used' : 'expired'}. Ask an admin of {name} for a new one.
                </ErrorMessage>
                {me.data && (
                  <Link className="text-sm text-accent hover:underline" href="/">
                    Go to your workspaces
                  </Link>
                )}
              </>
            ) : signedOut ? (
              <>
                <p className="text-sm text-fg-2">Sign in to join. Any of these works.</p>
                <SignInButtons config={config.data} callbackURL={`/invite/${token}`} onSignedIn={() => void me.reload()} />
              </>
            ) : me.data ? (
              <>
                <p className="text-sm text-fg-2">Signed in as {me.data.user.name}{me.data.user.email ? ` (${me.data.user.email})` : ''}.</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="lg" loading={join.pending} onClick={() => void onJoin()}>
                    Join {name}
                  </Button>
                  <Button variant="ghost" onClick={() => void signOut(`/invite/${token}`)}>
                    Not you? Sign out
                  </Button>
                </div>
                <MutationStatus m={join} />
              </>
            ) : me.error ? (
              <ErrorMessage onRetry={() => void me.reload()}>{me.error}</ErrorMessage>
            ) : (
              <Loading rows={1} />
            )}
          </CardContent>
        </Card>
      )}
    </main>
  );
}
