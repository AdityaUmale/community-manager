'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { finishTelegramSignIn, linkSignIn, signInErrorText, signInWith, startTelegramSignIn, type SocialProvider } from '@/lib/auth-client';
import type { PublicConfig } from '@/lib/types';
import { ErrorMessage } from './states';
import { Button, type ButtonVariant } from './ui/button';

/**
 * Sign in with Google: one way in for everyone new, founders and teammates alike. The chat
 * platforms come in during onboarding, as communities to connect, not as accounts. Only a server
 * with no Google sign-in set up (local and demo servers) shows the chat platforms' buttons.
 * `callbackURL` is where the person lands after signing in. `large` gives the sign-in page's tall,
 * full-width buttons.
 */
export function SignInButtons({ config, callbackURL = '/', onSignedIn, large = false }: { config: PublicConfig | null; callbackURL?: string; onSignedIn: () => void; large?: boolean }) {
  const [pending, setPending] = useState<SocialProvider | null>(null);
  const [error, setError] = useState<string | null>(null);

  function social(provider: SocialProvider) {
    setPending(provider);
    setError(null);
    // On success the browser leaves for the provider, so only a failure comes back here.
    void signInWith(provider, callbackURL).catch((err: unknown) => {
      setPending(null);
      setError(err instanceof Error ? err.message : String(err));
    });
  }

  // The chat platforms show only on a server without Google sign-in.
  const google = Boolean(config?.google);
  const discord = config?.discord ?? true;
  const telegram = config?.telegram ?? true;
  const slack = Boolean(config?.slack);
  // The sign-in page's buttons are all tall; elsewhere only Google's is.
  const googleClass = large ? 'h-12 w-full text-[15px]' : 'h-11 w-full text-[15px]';
  const otherClass = large ? googleClass : 'w-full';

  const others = (
    <div className="flex flex-col gap-2">
      {discord && (
        <Button size="lg" variant="outline" className={otherClass} loading={pending === 'discord'} onClick={() => social('discord')}>
          <ProviderLogo provider="discord" /> Continue with Discord
        </Button>
      )}
      {telegram && <TelegramSignIn onSignedIn={onSignedIn} className={otherClass} />}
      {slack && (
        <Button size="lg" variant="outline" className={otherClass} loading={pending === 'slack'} onClick={() => social('slack')}>
          <ProviderLogo provider="slack" /> Continue with Slack
        </Button>
      )}
    </div>
  );

  // A server without Google sign-in shows the ways that work, not a button that can't be pressed.
  if (config !== null && !google) {
    return (
      <div className="flex w-full flex-col gap-3">
        {others}
        {error && <ErrorMessage>{error}</ErrorMessage>}
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col gap-3">
      <Button size="lg" variant="outline" className={googleClass} loading={pending === 'google'} onClick={() => social('google')}>
        <ProviderLogo provider="google" className="size-[18px]" /> Continue with Google
      </Button>
      {google && <p className="text-xs text-pretty text-fg-3">We get only your name, email and picture from Google.</p>}
      {error && <ErrorMessage>{error}</ErrorMessage>}
    </div>
  );
}

/** Adds a sign-in to the signed-in account ("Connect Discord", "Add Google"); says so when it can't start. */
export function LinkSignInButton({ provider, callbackURL, variant = 'outline', size = 'sm', children }: { provider: SocialProvider; callbackURL?: string; variant?: ButtonVariant; size?: 'sm' | 'md'; children: ReactNode }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function start() {
    setPending(true);
    setError(null);
    void linkSignIn(provider, callbackURL).catch((err: unknown) => {
      setPending(false);
      setError(err instanceof Error ? err.message : String(err));
    });
  }

  return (
    <span className="flex flex-col items-end gap-1">
      <Button variant={variant} size={size} loading={pending} onClick={start}>
        {children}
      </Button>
      {error && (
        <span role="alert" className="max-w-xs text-right text-xs text-danger">
          {error}
        </span>
      )}
    </span>
  );
}

/** A sign-in provider's own logo, in its colors. */
export function ProviderLogo({ provider, className = 'size-4' }: { provider: string; className?: string }) {
  if (provider === 'google') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
        <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7Z" />
        <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" />
        <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1Z" />
        <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9Z" />
      </svg>
    );
  }
  return <img src={`/logos/${provider}.svg`} alt="" aria-hidden="true" className={className} />;
}

/** A sign-in that came back with `?error=…`, explained. Needs a Suspense boundary (it reads the URL). */
export function SignInError() {
  const error = useSearchParams().get('error');
  return error ? <ErrorMessage>{signInErrorText(error)}</ErrorMessage> : null;
}

/**
 * Sign in through the bot: open t.me, tap the number shown here, and this tab signs in by itself.
 * Works on any domain, unlike Telegram's Login Widget.
 */
function TelegramSignIn({ onSignedIn, className = 'w-full' }: { onSignedIn: () => void; className?: string }) {
  const [link, setLink] = useState<{ code: string; secret: string; matchCode: number; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!link) return;
    const timer = setInterval(() => {
      void finishTelegramSignIn(link.code, link.secret).then((status) => {
        if (status === 'done') {
          setLink(null);
          onSignedIn();
        }
        if (status === 'expired') {
          setLink(null);
          setError('The sign-in link expired. Try again.');
        }
      });
    }, 2_000);
    return () => clearInterval(timer);
  }, [link, onSignedIn]);

  async function start() {
    setError(null);
    try {
      const next = await startTelegramSignIn();
      setLink(next);
      window.open(next.url, '_blank', 'noopener');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <span className="flex flex-col gap-1">
      <Button size="lg" variant="outline" className={className} onClick={() => void start()}>
        <ProviderLogo provider="telegram" /> Continue with Telegram
      </Button>
      {link && (
        <span role="status" className="text-xs text-fg-3">
          In Telegram, tap <strong className="text-base">{link.matchCode}</strong>. This page updates by itself.{' '}
          <a className="text-accent hover:underline" href={link.url} target="_blank" rel="noreferrer">
            Open Telegram again
          </a>
        </span>
      )}
      {error && <span className="text-xs text-danger">{error}</span>}
    </span>
  );
}
