import { expect, test, type Page } from '@playwright/test';
import { API_URL } from '../playwright.config';

const TEST_HEADERS = { 'x-test-discord-id': 'u-founder' };

async function expectRendered(page: Page, heading: string | RegExp) {
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expect(page.getByText('Loading…')).toHaveCount(0);
  await expect(page.getByTestId('error-message')).toHaveCount(0);
}

test('every dashboard page renders without errors', async ({ page, request }) => {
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

  // With one workspace, home opens it; the full list is one click away.
  await page.goto('/');
  await expect(page).toHaveURL(new RegExp(`/w/${wsId}$`));
  await expectRendered(page, 'Overview');
  await page.goto('/?all=1');
  await expectRendered(page, 'Your workspaces');
  await expect(page.getByRole('link', { name: 'Open' })).toBeVisible();

  await page.goto(`/w/${wsId}`);
  await expectRendered(page, 'Overview');
  await expect(page.getByRole('heading', { name: 'Needs you' })).toBeVisible();
  // Insights for a period: what to act on and what people ask about.
  await expect(page.getByRole('heading', { name: 'Insights' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'To do' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What people ask about' })).toBeVisible();
  await pickFromMenu(page, /^Period:/, 'Last 90 days');
  await expect(page.getByRole('button', { name: 'Period: Last 90 days' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('overview.png'), fullPage: true });
  await page.screenshot({ path: test.info().outputPath('overview.png'), fullPage: true });

  await page.goto(`/w/${wsId}/onboarding`);
  await expectRendered(page, 'Setup');
  await expect(page.getByTestId('guild-name')).toHaveText('Hopper Community');
  await expect(page.getByText('Your bot is live in Hopper Community.')).toBeVisible();
  await page.getByText('Connect your issue tracker', { exact: true }).click(); // a finished step opens again
  await expect(page.getByLabel('Team for new issues')).toBeVisible(); // Linear destination picker loaded
  await page.screenshot({ path: test.info().outputPath('setup.png') });

  // The Inbox is a list and the open card beside it; deciding moves on to the next card.
  await page.goto(`/w/${wsId}/inbox`);
  await expectRendered(page, 'Inbox');
  const rows = page.getByTestId('inbox-row');
  await rows.filter({ hasText: 'Cloudflare Workers' }).click();
  const card = page.getByTestId('inbox-card').filter({ hasText: 'Cloudflare Workers' });
  await card.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Skipped.' })).toBeVisible();
  await expect(rows.filter({ hasText: 'Cloudflare Workers' })).toHaveCount(0);
  await page.getByTestId('toast').filter({ hasText: 'Skipped.' }).getByRole('button', { name: 'Undo' }).click();
  await expect(rows.filter({ hasText: 'Cloudflare Workers' })).toHaveCount(1);
  await rows.filter({ hasText: 'Your team said different things' }).click();
  const check = page.getByTestId('inbox-card').filter({ hasText: 'Your team said different things' });
  await check.getByRole('button', { name: 'Keep 2' }).click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Kept.' })).toBeVisible();
  await expect(check).toHaveCount(0);
  await expect(rows.filter({ hasText: 'Your team said different things' })).toHaveCount(0);

  // Keyboard: j moves to the next card.
  const firstRow = rows.first();
  await firstRow.click();
  await page.keyboard.press('j');
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');

  await page.goto(`/w/${wsId}/feedback`);
  await expectRendered(page, 'Feedback');
  // A Telegram group shares the workspace: each item says where it came from, and the list filters by community.
  // The items are a table: each row's first cell opens it, the others say where it came from.
  const feedbackRows = page.getByTestId('feedback-list').getByRole('row').filter({ has: page.getByTestId('feedback-row') });
  await expect(feedbackRows.filter({ hasText: 'unknown flag' })).toContainText('Telegram · Hopper Telegram');
  await expect(feedbackRows.filter({ hasText: 'Cloudflare Workers' })).toContainText('Discord · Hopper Community');
  await pickFromMenu(page, /^Community:/, 'Telegram · Hopper Telegram');
  await expect(feedbackRows).toHaveCount(1);
  await pickFromMenu(page, /^Community:/, 'All communities');
  await expect(feedbackRows).toHaveCount(3);
  const firstItem = page.getByTestId('feedback-row').first();
  await expect(firstItem).toBeVisible();
  await firstItem.click();
  // The item opens in a panel over the table; Esc closes it and focus goes back to its row.
  await expect(page.getByRole('heading', { level: 2, name: /^#\d+ / })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('feedback.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Reports' })).toBeHidden();
  await expect(firstItem).toBeFocused();
  await firstItem.click();
  // The modal says where the item sits in the list; j moves to the next one without closing it.
  await expect(page.getByRole('dialog').getByText(/^1 of \d+$/)).toBeVisible();
  await page.keyboard.press('j');
  await expect(page.getByRole('dialog').getByText(/^2 of \d+$/)).toBeVisible();
  await page.getByRole('link', { name: 'Open as a page' }).click();
  await expectRendered(page, /^#\d+ /);

  await page.goto(`/w/${wsId}/answers`);
  await expectRendered(page, 'Answers');
  await page.getByTestId('answer-row').first().click(); // "Needs you" shows first
  await expect(page.getByRole('link', { name: 'Answer it in the Inbox' }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: /^All/ }).click();
  await page.getByTestId('answer-list').getByRole('row').filter({ hasText: 'Answered by the bot' }).first().getByTestId('answer-row').click();
  await expect(page.getByRole('button', { name: /Fix this answer|Change what you taught/ }).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('answers.png') });

  await page.goto(`/w/${wsId}/memories`);
  await expectRendered(page, 'Knowledge');
  await expect(page.getByText('SAML SSO is included on the Team plan')).toBeVisible();
  await expect(page.getByText('Hopper moved to https://hopper.dev')).toBeVisible();
  await expect(page.getByText('Hopper is at https://lite.hopper.dev')).toBeHidden(); // an old version now, folded away
  await page.screenshot({ path: test.info().outputPath('knowledge.png') });

  // Settings opens on its first page, Team.
  await page.goto(`/w/${wsId}/settings`);
  await expectRendered(page, 'Settings');
  await expect(page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Team' })).toHaveAttribute('aria-current', 'page');
  // The person who set the workspace up owns it: no role picker or Remove on their row.
  await expect(page.locator('#people').getByText('Owner', { exact: true })).toBeVisible();
  // Why, in the badge's tooltip.
  await page.locator('#people').getByText('Owner', { exact: true }).hover();
  await expect(page.getByRole('tooltip')).toContainText('make another admin the owner');
  // Settings lists its pages in a rail beside them. Deleting everything opens a modal that asks for the workspace's name.
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Data & privacy' }).click();
  await expectRendered(page, 'Settings');
  await page.getByRole('button', { name: 'Delete all data…' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Delete all data in this workspace' })).toBeDisabled();
  await page.keyboard.press('Escape');
  // An old one-page link (#bot) opens the page that holds the section now.
  await page.goto(`/w/${wsId}/settings#bot`);
  await expectRendered(page, 'Settings');
  await expect(page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Behaviour' })).toHaveAttribute('aria-current', 'page');
  const botProfile = page.getByTestId('bot-profile');
  await botProfile.getByLabel('Name').fill('Hopper Helper');
  await botProfile.getByRole('button', { name: 'Save' }).click();
  await expect(botProfile.getByTestId('notice')).toContainText('Saved.');
  await expect(botProfile.getByRole('button', { name: 'Reset to default' })).toBeVisible();
  await botProfile.screenshot({ path: test.info().outputPath('bot-profile.png') });

  // ⌘K opens the command menu and goes to a page.
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('dialog').getByPlaceholder(/go to a page/).fill('Knowledge');
  await page.keyboard.press('Enter');
  await expectRendered(page, 'Knowledge');

  // Dark mode renders from the same tokens.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`/w/${wsId}/inbox`);
  await expectRendered(page, 'Inbox');
  await page.screenshot({ path: test.info().outputPath('inbox-dark.png') });

  expect(errors).toEqual([]);
});

test('the landing page shows the product and sign-in when signed out', async ({ browser }) => {
  // A fresh context without the test header's identity: the API answers 401.
  const page = await browser.newPage({ extraHTTPHeaders: {} });
  await page.route('**/api/me', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"signed out"}' }));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: /always there for your members/ })).toBeVisible();
  await expect(page.locator('#hero-actions').getByRole('link', { name: 'Start your 7-day free trial' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: /Try it free for 7 days/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('landing.png'), fullPage: true });
  await page.locator('#hero-actions').getByRole('link', { name: 'Start your 7-day free trial' }).click();
  // The demo API has no Google sign-in, as production until it's set up: the ways that work show straight
  // away, with no Google button that can't be pressed (with Google on, they fold under "Signed up … before?").
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Continue with Discord' })).toBeVisible();
  // The demo API has no sign-in providers: the button says so instead of spinning.
  await page.getByRole('button', { name: 'Continue with Discord' }).click();
  await expect(page.getByTestId('error-message')).toContainText('isn’t available right now');
  await expect(page.getByRole('button', { name: 'Continue with Discord' })).toBeEnabled();
  await page.close();
});

test("a workspace you're not on says so once, with a way home", async ({ page, request }) => {
  const me = await request.get(`${API_URL}/api/me`, { headers: TEST_HEADERS });
  const wsId = ((await me.json()) as { workspaces: { id: string }[] }).workspaces[0]?.id;
  expect(wsId).toBeTruthy();
  // Someone else: the same build, but every API call goes out as a stranger.
  await page.route('**/api/**', (route) => route.continue({ headers: { ...route.request().headers(), 'x-test-discord-id': 'u-stranger' } }));
  await page.goto(`/w/${wsId}/inbox`);
  await expect(page.getByRole('heading', { level: 1, name: /This workspace can.t be opened/ })).toBeVisible();
  await expect(page.getByText(/not on this workspace's team/)).toHaveCount(1);
  await page.getByRole('link', { name: 'Go to your workspaces' }).click();
  await expectRendered(page, 'Your workspaces');
});

/** Opens a filter field (its accessible name starts with what it picks) and picks one choice. */
async function pickFromMenu(page: Page, field: RegExp, choice: string) {
  await page.getByRole('button', { name: field }).click();
  await page.getByRole('menuitemradio', { name: choice }).click();
}
