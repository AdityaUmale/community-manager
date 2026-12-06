import { expect, test } from '@playwright/test';
import { API_URL } from '../playwright.config';

const TEST_HEADERS = { 'x-test-discord-id': 'u-founder' };

/** Community types and areas (docs/communities-plan.md): the setup question, a course's words, areas, and PDF upload. */
test('a course community gets its own words, areas, and PDF upload', async ({ page, request }) => {
  const me = await request.get(`${API_URL}/api/me`, { headers: TEST_HEADERS });
  expect(me.ok()).toBe(true);
  const { guilds } = (await me.json()) as { guilds: { workspaceId: string | null }[] };
  const wsId = guilds.find((g) => g.workspaceId)?.workspaceId;
  expect(wsId).toBeTruthy();

  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });

  try {
    // The question, from Settings.
    await page.goto(`/w/${wsId}/settings/behaviour`);
    const typePanel = page.getByRole('region', { name: 'What your community is about' });
    await expect(typePanel).toBeVisible();
    await typePanel.getByRole('radio', { name: /A course or coaching program/ }).check();
    await typePanel.getByRole('button', { name: 'Save' }).click();
    await expect(typePanel.getByText(/Saved\. The bot treats this as a course or coaching program\./)).toBeVisible();

    // A course has problems, not bugs.
    await page.goto(`/w/${wsId}/feedback`);
    await expect(page.getByText(/Problems and requests from your community/)).toBeVisible();

    // Courses get Areas next to their channels.
    await page.goto(`/w/${wsId}/settings/channels`);
    const areas = page.getByRole('region', { name: 'Areas' });
    await expect(areas).toBeVisible();
    await areas.getByRole('button', { name: 'Add an area' }).click();
    await areas.getByLabel('Name').fill('Cohort 7');
    await areas.getByRole('checkbox').first().check();
    await areas.getByRole('button', { name: 'Save area' }).click();
    await expect(areas.getByText('Cohort 7', { exact: true })).toBeVisible();
    await areas.getByRole('button', { name: 'Edit' }).click();
    // Deleting asks twice, and says what happens to what the area held.
    await areas.getByRole('button', { name: 'Delete' }).click();
    await expect(areas.getByText(/stays hidden/)).toBeVisible();
    await areas.getByRole('button', { name: 'Delete' }).click();
    await expect(areas.getByText('Cohort 7', { exact: true })).toHaveCount(0);

    // Knowledge takes a PDF.
    await page.goto(`/w/${wsId}/memories`);
    await page.getByRole('button', { name: 'Add docs' }).click();
    await page.getByRole('tab', { name: 'Upload a PDF' }).click();
    await expect(page.getByLabel('A PDF with text in it')).toBeVisible();

    expect(errors).toEqual([]);
  } finally {
    // The smoke test that runs next expects a software product.
    await request.patch(`${API_URL}/api/w/${wsId}/settings`, { headers: TEST_HEADERS, data: { communityType: 'software' } });
  }
});
