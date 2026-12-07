import { brand } from './brand';

/**
 * The repository's GitHub star count for the landing nav, cached for an hour. Null when
 * `brand.sourceUrl` isn't a GitHub repository or GitHub doesn't answer in time; the nav then
 * shows the button without a count.
 */
export async function githubStars(): Promise<number | null> {
  const repo = brand.sourceUrl.match(/^https:\/\/github\.com\/([^/]+\/[^/]+?)\/?$/)?.[1];
  if (!repo) return null;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: { Accept: 'application/vnd.github+json' },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const { stargazers_count: stars } = (await res.json()) as { stargazers_count?: unknown };
    return typeof stars === 'number' ? stars : null;
  } catch {
    return null;
  }
}

/** 950 → "950", 1234 → "1.2k", 31077 → "31.1k". */
export function formatStars(stars: number): string {
  if (stars < 1000) return String(stars);
  return `${(stars / 1000).toFixed(1).replace(/\.0$/, '')}k`;
}
