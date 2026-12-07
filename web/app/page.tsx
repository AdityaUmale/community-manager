import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { Suspense } from 'react';
import { Home } from '@/components/home';
import { Landing } from '@/components/landing';
import { UrlNotices } from '@/components/url-notices';
import { githubStars } from '@/lib/github-stars';

export const metadata: Metadata = { alternates: { canonical: '/' } };

/**
 * `/`: the landing page for visitors, the home page for people signed in. Without a session cookie
 * the landing is rendered on the server at once, so a visitor never waits on the API (or sees an
 * error when it's down). With one, the home page asks the API, and falls back to the landing if
 * the session turns out to have expired. Better Auth's cookie is `cm.session_token`
 * (`advanced.cookiePrefix` in server/src/api/auth.ts), `__Secure-` prefixed over https.
 */
export default async function Page() {
  const jar = await cookies();
  const hasSession = jar.getAll().some((c) => c.name.endsWith('cm.session_token'));
  // Playwright signs in with a test header instead of a cookie.
  if (!hasSession && !process.env.NEXT_PUBLIC_TEST_DISCORD_ID && !process.env.NEXT_PUBLIC_TEST_USER_ID) {
    return (
      <Landing
        stars={await githubStars()}
        notices={
          <Suspense>
            <UrlNotices />
          </Suspense>
        }
      />
    );
  }
  return <Home />;
}
