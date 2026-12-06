import { defineConfig, devices } from '@playwright/test';

export const API_URL = 'http://localhost:4101';
const WEB_URL = 'http://localhost:4100';

/**
 * Smoke test against the seeded demo API (server/src/sim/demoServer.ts on fakes).
 * The demo API resets the `cm_sim` database on every start, so both servers start fresh.
 * Postgres must be running (`docker compose up -d` at the repo root).
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: { baseURL: WEB_URL, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'NODE_ENV=test LOG_LEVEL=warn npx tsx src/sim/demoServer.ts',
      cwd: '../server',
      url: `${API_URL}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'pipe',
    },
    {
      command: 'npx next build && npx next start -p 4100',
      url: WEB_URL,
      env: { API_URL, NEXT_PUBLIC_TEST_DISCORD_ID: 'u-founder', NEXT_DIST_DIR: '.next-e2e' },
      reuseExistingServer: false,
      timeout: 240_000,
    },
  ],
});
