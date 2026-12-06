import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crawlSite } from '../../src/adapters/ingest/crawler';
import { retrieve } from '../../src/core/retrieval';
import { startDocsSite, type DocsSite } from '../../src/fakes/fakeDocsSite';
import { Sim } from '../../src/sim/harness';

let site: DocsSite;
beforeAll(async () => {
  site = await startDocsSite();
});
afterAll(async () => site.close());

describe('crawler', () => {
  it('uses the sitemap when there is one', async () => {
    const pages = await crawlSite(fetch, site.url);
    expect(pages.length).toBe(site.pages.length);
  });
  it('falls back to BFS, respects robots.txt and the page cap', async () => {
    const bfs = await startDocsSite({ sitemap: false, disallow: ['/docs/deploy'] });
    try {
      const pages = await crawlSite(fetch, `${bfs.url}/docs`);
      expect(pages.length).toBeGreaterThan(30);
      expect(pages.some((p) => p.url.includes('/docs/deploy'))).toBe(false);
      const capped = await crawlSite(fetch, `${bfs.url}/docs`, 5);
      expect(capped).toHaveLength(5);
    } finally {
      await bfs.close();
    }
  });
});

describe('retrieval over the fixture docs', () => {
  it('returns the expected page for fixture queries', async () => {
    const sim = await Sim.create('offline');
    const g = await sim.guild();
    await sim.docsSource(g);
    const cases: [string, string][] = [
      ['default retries backoff exponential', '/docs/jobs/retries'],
      ['maximum payload size HOPPER_E_PAYLOAD_TOO_LARGE', '/docs/limits'],
      ['verify webhook signature signing secret', '/docs/webhooks'],
      ['cron schedule timezone daylight saving', '/docs/schedules/timezones'],
      ['dead letter queue replay jobs', '/docs/jobs/dead-letter-queue'],
      ['SAML SSO SCIM audit logs enterprise', '/docs/account/sso'],
      ['migrate from Celery tasks', '/docs/migrate/celery'],
      ['concurrency key limit per customer', '/docs/jobs/concurrency'],
      ['regions eu-west data residency', '/docs/regions'],
      ['hopper dev local development server', '/docs/local-development'],
    ];
    let hits = 0;
    for (const [q, expected] of cases) {
      const r = await retrieve(sim.ctx, g.workspaceId, q, 5);
      if (r.evidence.some((e) => e.url?.includes(expected))) hits++;
      else console.warn(`miss: ${q} → ${r.evidence.map((e) => e.url).join(', ')}`);
    }
    await sim.close();
    expect(hits).toBe(cases.length);
  });
});
