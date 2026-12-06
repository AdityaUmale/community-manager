'use client';

import type { CaptureResult, PostHog } from 'posthog-js';

/**
 * Product analytics in the browser (docs/posthog-analytics-plan.md). The server reports what
 * happened; this reports page views and a few clicks. Rules it keeps:
 * - Off unless the API's `/config` carries a project key (production only).
 * - A signed-out visitor gets no cookie and nothing in local storage. Their anonymous id rides on the
 *   link to sign-in and back, so the landing visit and the sign-up are one person in PostHog.
 * - URLs lose their ids, invite tokens, query strings and hashes before they're sent.
 * - Clicks are captured automatically only on signed-out pages; the dashboard shows members' words.
 * - Only the landing page, sign-in and onboarding are ever recorded, with inputs masked.
 */

let posthog: PostHog | null = null;
let starting: Promise<void> | null = null;
let signedIn = false;

/** Campaign tags and the linking site, carried from the landing page to sign-up without storing anything. */
const ATTRIBUTION_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'referrer_host'] as const;
type Attribution = Partial<Record<(typeof ATTRIBUTION_KEYS)[number], string>>;
let attribution: Attribution = {};

/** The visitor's anonymous PostHog id, carried on the same links as the campaign tags; nothing keeps it. */
const VISITOR_KEY = 'ph_id';
const VISITOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let visitorId: string | null = null;
const CARRIED_KEYS: readonly string[] = [...ATTRIBUTION_KEYS, VISITOR_KEY];

/** Whether an address asks for something beyond saying where the visitor came from (`?all=1`, an error code). */
export function hasOwnQuery(search: string): boolean {
  return [...new URLSearchParams(search).keys()].some((key) => !CARRIED_KEYS.includes(key));
}

const ID_SEGMENT = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{6,}|[\w-]{16,})$/i;

/** `/w/3f2c…/feedback/9a1b…` becomes `/w/:id/feedback/:id`; an invite link never keeps its token. */
export function cleanPath(pathname: string): string {
  const parts = pathname.split('/');
  if (parts[1] === 'invite' && parts[2]) return '/invite/:token';
  return parts.map((p) => (ID_SEGMENT.test(p) ? ':id' : p)).join('/');
}

/** Our own URLs keep their cleaned path and campaign tags; any other site keeps only its origin. */
function cleanUrl(value: string): string {
  if (value.startsWith('/')) return cleanPath(value.split(/[?#]/)[0]);
  if (!/^https?:\/\//i.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.origin !== window.location.origin) return url.origin;
    const kept = new URLSearchParams();
    for (const key of ATTRIBUTION_KEYS) if (url.searchParams.get(key)) kept.set(key, url.searchParams.get(key)!.slice(0, 64));
    const query = kept.toString();
    return `${url.origin}${cleanPath(url.pathname)}${query ? `?${query}` : ''}`;
  } catch {
    return '';
  }
}

/** Cleans every string in the properties, however deep: exception frames and element lists hold URLs too. */
function cleanProperties(props: Record<string, unknown> | unknown[] | undefined, depth = 0): void {
  if (!props || depth > 6) return;
  const bag = props as Record<string, unknown>;
  for (const [key, value] of Object.entries(bag)) {
    if (typeof value === 'string') bag[key] = cleanUrl(value);
    else if (value && typeof value === 'object') cleanProperties(value as Record<string, unknown>, depth + 1);
  }
}

/** Pages a signed-out visitor sees: nothing on them is private. */
const isPublicPath = (path: string) => path === '/' || path === '/sign-in' || path === '/terms' || path === '/privacy' || path === '/refunds';
/** Where a recording helps: the landing page and sign-in for visitors, onboarding for new founders. */
function isRecordedPath(path: string): boolean {
  if (signedIn) return path === '/start' || path.startsWith('/setup/') || /^\/w\/[^/]+\/onboarding/.test(path);
  // A recording keeps the page's full address, so sign-in is recorded only when it carries no link to come back to.
  return path === '/' || (path === '/sign-in' && !new URLSearchParams(window.location.search).has('next'));
}

function beforeSend(event: CaptureResult | null): CaptureResult | null {
  if (!event) return null;
  const automatic = event.event === '$autocapture' || event.event === '$rageclick' || event.event === '$copy_autocapture';
  if (automatic && (signedIn || !isPublicPath(window.location.pathname))) return null;
  cleanProperties(event.properties);
  cleanProperties(event.$set);
  cleanProperties(event.$set_once);
  return event;
}

function readAttribution(visitor: boolean): Attribution {
  const found: Attribution = {};
  const query = new URLSearchParams(window.location.search);
  for (const key of ATTRIBUTION_KEYS) {
    const value = query.get(key)?.trim().slice(0, 64);
    if (value) found[key] = value;
  }
  // The referring site counts only for a visitor arriving on the landing page; after a sign-in the referrer is the sign-in provider.
  if (visitor && window.location.pathname === '/' && !found.referrer_host && document.referrer) {
    try {
      const host = new URL(document.referrer).hostname;
      if (host && host !== window.location.hostname) found.referrer_host = host.slice(0, 64);
    } catch {
      // Not a URL: no referrer.
    }
  }
  return found;
}

/** Adds what's known about the visitor (where they came from, their anonymous id) to a link back into the app. */
export function withAttribution(href: string): string {
  const visitor = signedIn ? null : visitorId;
  if (!Object.keys(attribution).length && !visitor) return href;
  try {
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin) return href;
    for (const key of ATTRIBUTION_KEYS) if (attribution[key] && !url.searchParams.has(key)) url.searchParams.set(key, attribution[key]);
    if (visitor) url.searchParams.set(VISITOR_KEY, visitor);
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return href;
  }
}

/** Links to the sign-in page carry the visitor's campaign tags along, since nothing is stored between pages. */
function carryAttribution(event: MouseEvent): void {
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!(link instanceof HTMLAnchorElement) || link.origin !== window.location.origin || link.pathname !== '/sign-in') return;
  link.href = withAttribution(link.href);
}

/** Takes carried values out of the address bar once they've been read. */
function removeFromAddress(keys: readonly string[]): void {
  const url = new URL(window.location.href);
  if (!keys.some((key) => url.searchParams.has(key))) return;
  for (const key of keys) url.searchParams.delete(key);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

/** Once signed in, the tags that came back on the URL are sent to the server, then removed from the address bar. */
async function reportAttribution(): Promise<void> {
  if (Object.keys(attribution).length) {
    await fetch('/api/attribution', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(attribution) }).catch(() => null);
  }
  removeFromAddress(CARRIED_KEYS);
}

async function json<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(path, { credentials: 'same-origin' });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

async function start(): Promise<void> {
  try {
    const config = await json<{ analytics?: { key: string; host: string } | null }>('/api/config');
    if (!config?.analytics?.key) return;
    const session = await json<{ user?: { id?: string } } | null>('/api/auth/get-session');
    const userId = session?.user?.id ?? null;
    signedIn = Boolean(userId);
    attribution = readAttribution(!signedIn);
    const carried = new URLSearchParams(window.location.search).get(VISITOR_KEY);
    visitorId = carried && VISITOR_ID.test(carried) ? carried : null;
    if (signedIn) void reportAttribution();
    else {
      removeFromAddress([VISITOR_KEY]);
      document.addEventListener('click', carryAttribution, true);
    }

    const { default: client } = await import('posthog-js');
    client.init(config.analytics.key, {
      api_host: config.analytics.host,
      ui_host: 'https://eu.posthog.com',
      // Signed out: nothing is written to the browser. Signed in: the identity survives a reload.
      persistence: signedIn ? 'localStorage+cookie' : 'memory',
      person_profiles: 'identified_only',
      // Page views are sent by <Analytics />, one per route.
      capture_pageview: false,
      capture_pageleave: true,
      autocapture: true,
      mask_all_element_attributes: true,
      rageclick: false,
      capture_dead_clicks: false,
      capture_performance: false,
      enable_heatmaps: false,
      disable_surveys: true,
      capture_exceptions: true,
      disable_session_recording: true,
      session_recording: { maskAllInputs: true },
      before_send: beforeSend,
      // The id this visitor had on the page before: signing in then joins that visit to the account.
      bootstrap: visitorId ? { distinctID: visitorId, isIdentifiedID: false } : undefined,
    });
    if (userId) client.identify(userId);
    else visitorId = client.get_distinct_id();
    posthog = client;
  } catch {
    // Analytics never breaks the page.
  }
}

/** Starts analytics once; safe to call from anywhere. */
export function startAnalytics(): Promise<void> {
  starting ??= start();
  return starting;
}

/** A click or step worth counting. Names and properties are short and fixed: never anything typed by a person. */
export function track(event: string, properties: Record<string, string | number | boolean | null> = {}): void {
  void startAnalytics().then(() => posthog?.capture(event, properties));
}

/** One page view per route, with the workspace in view attached to everything sent from it. */
export function pageview(pathname: string): void {
  void startAnalytics().then(() => {
    if (!posthog) return;
    const workspaceId = /^\/(?:w|setup)\/([^/]+)/.exec(pathname)?.[1];
    if (workspaceId) posthog.register({ workspace_id: workspaceId });
    else posthog.unregister('workspace_id');
    posthog.capture('$pageview');
    if (isRecordedPath(pathname)) posthog.startSessionRecording();
    else posthog.stopSessionRecording();
  });
}

/** Forgets who was signed in on this browser. */
export async function resetAnalytics(): Promise<void> {
  await startAnalytics();
  posthog?.reset();
}
