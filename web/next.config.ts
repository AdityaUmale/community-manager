import type { NextConfig } from 'next';

const apiUrl = process.env.API_URL ?? 'http://localhost:4001';
// A tunnel in front of the dev server (Slack needs a public https address) is its own host name.
const appHost = process.env.APP_URL ? new URL(process.env.APP_URL).hostname : '';

const nextConfig: NextConfig = {
  // The Playwright build goes to its own folder so it never replaces the normal `.next` build.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  allowedDevOrigins: appHost && appHost !== 'localhost' ? [appHost] : [],
  // PDF uploads (up to 15 MB) pass through the /api rewrite in development; production's Caddy sends /api straight to the API.
  experimental: { proxyClientMaxBodySize: '16mb' },
  // The API (and Better Auth under /api/auth) is reached through this rewrite,
  // so the session cookie stays first-party on the app's own origin.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
