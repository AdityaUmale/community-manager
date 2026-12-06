/** Thin JSON wrapper for the API, which the browser reaches same-origin through the `/api/*` rewrite. */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Playwright sets this at build time; the API honours the header only when it runs with NODE_ENV=test. */
const testDiscordId = process.env.NEXT_PUBLIC_TEST_DISCORD_ID;
/** Or a test identity with no chat account, standing for someone who signed up with Google (the demo's fresh start). */
const testUserId = process.env.NEXT_PUBLIC_TEST_USER_ID;

/** A request that hasn't answered by then has failed, so no spinner turns forever. Imports and uploads finish well within it. */
const TIMEOUT_MS = 30_000;

/** What a failure without a message from the server means, in words. */
function statusText(status: number): string {
  if (status === 401) return 'You were signed out. Reload the page to sign in again.';
  if (status === 403) return 'You don’t have access to this.';
  if (status === 404) return 'This isn’t here any more. Reload the page.';
  if (status === 429) return 'Too many requests. Wait a minute, then try again.';
  if (status >= 500) return 'The server had a problem. Try again in a minute.';
  return 'That didn’t work. Try again.';
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (testDiscordId) headers['x-test-discord-id'] = testDiscordId;
  if (testUserId) headers['x-test-user-id'] = testUserId;

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: 'same-origin',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    // No answer at all: offline, the connection dropped, or the server took too long.
    const timedOut = err instanceof DOMException && err.name === 'TimeoutError';
    throw new ApiError(0, timedOut ? 'The server is taking too long to answer. Check your connection and try again.' : 'Can’t reach the server. Check your connection and try again.');
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  // A proxy's error page or a crash returns no JSON; only the API's own messages are shown as they are.
  if (!res.ok) throw new ApiError(res.status, data?.error ?? data?.message ?? statusText(res.status));
  return data as T;
}

/** Uploads a PDF as the request body; the server reads its text (POST /sources/pdf). */
export async function uploadPdf<T>(path: string, file: File): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/pdf', 'x-file-name': encodeURIComponent(file.name) };
  if (testDiscordId) headers['x-test-discord-id'] = testDiscordId;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method: 'POST', headers, body: file, credentials: 'same-origin', signal: AbortSignal.timeout(TIMEOUT_MS * 2) });
  } catch {
    throw new ApiError(0, 'The upload didn’t finish. Check your connection and try again.');
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (res.status === 413) throw new ApiError(413, 'That PDF is too big. The limit is 15 MB.');
  if (!res.ok) throw new ApiError(res.status, data?.error ?? data?.message ?? statusText(res.status));
  return data as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof TypeError) return 'Can’t reach the server. Check your connection and try again.';
  return err instanceof Error ? err.message : String(err);
}
