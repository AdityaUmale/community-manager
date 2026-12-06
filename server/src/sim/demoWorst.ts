/**
 * Worst-case and empty workspaces for the demo API, to stress the dashboard (the break-ui pass):
 *   DEMO_WORST=1 NODE_ENV=test npx tsx src/sim/demoServer.ts
 * The data goes in through the same doors as the demo's: messages through the bot's pipeline,
 * and the bulk rows (hundreds of items and facts) straight into the database the API reads. Every
 * value is something a real community produces, or the longest the platform or our API accepts:
 * Discord names up to 32 characters, server names up to 100, Telegram group titles up to 128,
 * facts up to 1,500 (FACT_MAX), emails up to 254. Never on by default: a second workspace changes
 * what the dashboard's smoke test sees.
 */
import { randomUUID } from 'node:crypto';
import { claimIfUnowned } from '../core/team';
import { getWorkspace, settingsOf, updateSettings } from '../core/workspace';
import type { Sim } from './harness';

/** Names the dev-only toggle in the dashboard looks for. */
export const WORST_NAME = 'Northwind Industries Holdings — Developer Community & Customer Support Hub (EMEA)';
export const EMPTY_NAME = 'Quiet Corner';

const LONG_URL = 'https://docs.northwind-industries-holdings.example.com/platform/v3/reference/authentication/oauth2-client-credentials-flow#refreshing-access-tokens-without-user-interaction';

export async function seedWorstCase(sim: Sim, founderUserId: string): Promise<string> {
  const g = await sim.guild(WORST_NAME, {}, 'g-northwind');
  await sim.docsSource(g);
  await sim.connect(g, 'linear', 'linear_completed');
  // Display names at Discord's 32-character limit, one-letter-ish names, other scripts, an emoji first.
  const ola = sim.user(g, 'u-ola', 'Aleksandra Wiśniewska-Kowalczyk');
  const jo = sim.user(g, 'u-jo', 'Jo');
  const thao = sim.user(g, 'u-thao', 'Nguyễn Thị Phương Thảo');
  const fox = sim.user(g, 'u-fox', '🦊 kitsune');
  const rahman = sim.user(g, 'u-rahman', 'محمد عبد الرحمن');
  const bart = sim.user(g, 'u-bart', 'bartholomew.fitzgerald.northwind');

  // Questions: a long one with an unbroken link, a one-word one, other scripts, markup that must stay text.
  await sim.say(g, ola, g.help, `Hi all, we're migrating our three production tenants from the v2 API to v3 this weekend and the OAuth client-credentials flow keeps returning invalid_grant after exactly 3600 seconds even though the docs at ${LONG_URL} say refresh should happen without any user interaction. Is there a supported way to rotate the secret without downtime, and does this also apply to the EU data residency region?`);
  await sim.say(g, jo, g.help, 'pricing?');
  await sim.say(g, thao, g.help, 'Làm sao để xuất dữ liệu sang CSV mà không bị lỗi font tiếng Việt?');
  await sim.say(g, rahman, g.help, 'كيف يمكنني تغيير لغة الواجهة إلى العربية؟');
  await sim.say(g, fox, g.help, 'does the **beta** support <b>webhooks</b> &amp; retries? 🙏');
  // The same question many times, so its count and "asked" chip get big.
  for (let i = 0; i < 12; i++) await sim.say(g, sim.user(g, `u-ask-${i}`, `member${i}`), g.help, 'pricing?');

  // Feedback through the pipeline: long, short, other scripts.
  await sim.say(g, bart, g.feedback, `Bug: after upgrading to 3.14.2 the dashboard export to XLSX silently drops every row after 65,536 and the downloaded file name becomes Northwind_Industries_Holdings_Quarterly_Revenue_Report_Q3_2026_FINAL_v12_reviewed_by_finance.xlsx which Windows refuses to open`);
  await sim.say(g, jo, g.feedback, 'bug: login broken');
  await sim.say(g, thao, g.feedback, 'Lỗi: ứng dụng bị treo khi tải lên ảnh lớn hơn 10MB trên iPhone 15 Pro Max');
  await sim.say(g, rahman, g.feedback, 'طلب ميزة: دعم الوضع الداكن في تطبيق الهاتف');

  // The model's title is unbounded (core/prompts.ts), so give one item the long title a model writes.
  const first = await sim.db.feedbackItem.findFirst({ where: { workspaceId: g.workspaceId }, orderBy: { number: 'asc' } });
  if (first)
    await sim.db.feedbackItem.update({
      where: { id: first.id },
      data: { title: 'XLSX export drops every row after 65,536 and produces a file name Windows refuses to open after upgrading to 3.14.2 on the EU data residency region' },
    });

  // Facts: one at FACT_MAX with an unbroken link, a one-word one, other scripts.
  const longFact = `${'Enterprise customers on the EU data residency region must rotate OAuth client secrets through the admin console, not the API, because the API rotation endpoint is disabled for tenants with customer-managed keys. '.repeat(6)}Reference: ${LONG_URL}`.slice(0, 1_500);
  await sim.command(g, sim.founder, 'remember', { fact: longFact });
  await sim.command(g, sim.founder, 'remember', { fact: 'Yes.' });
  await sim.command(g, sim.founder, 'remember', { fact: 'Ứng dụng hỗ trợ xuất CSV với mã hoá UTF-8 có BOM từ phiên bản 3.2.' });

  // A Telegram group with a title near Telegram's 128-character limit, in Cyrillic.
  await sim.db.user.createMany({ data: [{ id: founderUserId, name: 'Test user', email: `${founderUserId}@test.invalid` }], skipDuplicates: true });
  await claimIfUnowned(sim.ctx, g.workspaceId, founderUserId);
  const t = await sim.telegramGroup('Northwind Holdings · Беларусь / Україна / Polska — пользователи, бета-тестеры и партнёры (официальная группа)', { workspaceId: g.workspaceId });
  const current = settingsOf(await getWorkspace(sim.ctx, g.workspaceId));
  await updateSettings(sim.ctx, g.workspaceId, { readChannelIds: [...current.readChannelIds, t.main], answerChannelIds: [...current.answerChannelIds, t.main] });
  await sim.tgSay(t.chatId, sim.tgUser(t, 501, 'Константин Константинопольский'), 'Ошибка: после обновления не приходят уведомления на Android 14');

  // Bulk rows the API reads directly: hundreds of feedback items (the list's realistic upper bound)
  // with reporter counts from 1 to 1,284, and hundreds of facts.
  const last = await sim.db.feedbackItem.aggregate({ where: { workspaceId: g.workspaceId }, _max: { number: true } });
  const start = (last._max.number ?? 0) + 1;
  const areas = ['Billing', 'SSO', 'Webhooks', 'Exports', 'Mobile app', 'Audit log', 'Search', 'Notifications', 'Permissions', 'Rate limits'];
  const symptoms = ['times out after 30 seconds', 'shows the wrong currency for EU customers', 'loses changes when two people edit at once', 'fails silently with no error', 'returns 502 during the nightly sync', 'ignores the saved filter', 'duplicates every entry', 'is unreadable in dark mode'];
  const statuses = ['pending_approval', 'tracked', 'shipped', 'skipped', 'closed'] as const;
  await sim.db.feedbackItem.createMany({
    data: Array.from({ length: 320 }, (_, i) => ({
      workspaceId: g.workspaceId,
      number: start + i,
      kind: i % 3 === 0 ? ('request' as const) : ('bug' as const),
      title: `${areas[i % areas.length]} ${symptoms[i % symptoms.length]}`,
      summary: `${areas[i % areas.length]} ${symptoms[i % symptoms.length]}.`,
      status: statuses[i % statuses.length],
      reporterCount: i === 0 ? 1_284 : (i % 7) + 1,
      createdAt: new Date(sim.clock.now().getTime() - i * 3_600_000),
    })),
  });
  await sim.db.memory.createMany({
    data: Array.from({ length: 240 }, (_, i) => ({
      workspaceId: g.workspaceId,
      kind: 'team_fact' as const,
      content: `${areas[i % areas.length]}: ${symptoms[(i + 3) % symptoms.length].replace(/^(is|fails|returns|shows|loses|ignores|duplicates|times)/, 'no longer $1')} since release 3.${i % 20}.`,
      question: i % 2 ? `Does ${areas[i % areas.length].toLowerCase()} still have that problem?` : null,
      createdAt: new Date(sim.clock.now().getTime() - i * 7_200_000),
    })),
  });

  // Docs with a long file name, a failed one with a long error, and one still being read.
  await sim.db.source.createMany({
    data: [
      { workspaceId: g.workspaceId, kind: 'text', url: 'text:northwind-handbook', title: 'Northwind Developer Platform — Complete API Reference, Migration Guide and Troubleshooting Handbook for v3.x (2026 edition, internal draft 14).pdf', content: 'Handbook.', status: 'ready', lastSyncedAt: sim.clock.now() },
      { workspaceId: g.workspaceId, kind: 'docs_site', url: LONG_URL, status: 'error', error: 'The site answered 403 Forbidden for every page under /platform/v3/reference/ — it may block crawlers, require a login, or sit behind a VPN that only allows the office network.' },
      { workspaceId: g.workspaceId, kind: 'docs_site', url: 'https://status.northwind.example.com', status: 'syncing' },
    ],
  });

  // Months of history at a large community's volume: hundreds of questions a day, thousands in a period.
  await seedHistory(sim.db, { workspaceId: g.workspaceId, communityId: g.communityId, channelId: g.help }, sim.clock.now(), { scale: 25 });

  // A team at its realistic size: long names and emails, a one-letter name, other scripts.
  const people = [
    ['Aleksandra Wiśniewska-Kowalczyk', 'aleksandra.wisniewska-kowalczyk@northwind-industries-holdings.example.com'],
    ['bartholomew.fitzgerald', 'bartholomew.fitzgerald@northwind-industries-holdings.example.com'],
    ['Jo', 'jo@nw.io'],
    ['Nguyễn Thị Phương Thảo', 'thao.nguyen@northwind.vn'],
    ['محمد عبد الرحمن', 'm.abdelrahman@northwind.ae'],
    ...Array.from({ length: 30 }, (_, i) => [`Support Agent ${i + 1}`, `support-agent-${i + 1}@northwind.example.com`]),
  ];
  for (const [i, [name, email]] of people.entries()) {
    const id = `worst-user-${i}`;
    await sim.db.user.upsert({ where: { id }, update: {}, create: { id, name, email } });
    await sim.db.workspaceMember.create({ data: { workspaceId: g.workspaceId, userId: id, role: i < 3 ? 'admin' : 'member', invitedBy: founderUserId } });
  }
  return g.workspaceId;
}

/**
 * Months of questions and reports behind a workspace, for the Overview's activity chart: fewer on
 * weekends, the bot answering more as the weeks go by (docs added, answers corrected), a quiet day
 * now and then, and a burst of bug reports after a release. Straight into the database, like the
 * bulk rows above, and the same every run. `scale` multiplies the daily volume.
 */
export async function seedHistory(db: Sim['db'], at: { workspaceId: string; communityId: string; channelId: string }, now: Date, { days = 90, scale = 1 } = {}): Promise<void> {
  let seed = 7;
  const random = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  const DAY = 86_400_000;
  const asked = ['How do I export to CSV?', 'Is SSO included on the Team plan?', 'Where do I find my API key?', 'Does the webhook retry on failure?', 'Can I change my workspace URL?', 'Is there a dark mode?', 'How do I invite my team?', 'Why is the sync stuck on "pending"?'];
  const messages: { id: string; workspaceId: string; communityId: string; platformMessageId: string; channelId: string; authorId: string; authorName: string; content: string; classification: 'question'; isQuestion: boolean; postedAt: Date }[] = [];
  const answers: { workspaceId: string; messageId: string; decision: 'posted' | 'escalated' | 'silent'; createdAt: Date }[] = [];
  const escalations: { workspaceId: string; messageId: string; status: string; createdAt: Date }[] = [];
  for (let d = days - 1; d >= 1; d--) {
    const day = new Date(now.getTime() - d * DAY);
    const weekend = day.getUTCDay() === 0 || day.getUTCDay() === 6;
    const quiet = random() < 0.03;
    const count = quiet ? 0 : Math.round((weekend ? 4 : 10) * scale * (0.7 + random() * 0.6));
    const botRate = 0.42 + 0.4 * (1 - d / days);
    for (let i = 0; i < count; i++) {
      const id = randomUUID();
      const postedAt = new Date(day.getTime() - Math.floor(random() * 20 * 3_600_000));
      const author = `u-hist-${Math.floor(random() * 400)}`;
      messages.push({ id, workspaceId: at.workspaceId, communityId: at.communityId, platformMessageId: `hist-${id}`, channelId: at.channelId, authorId: author, authorName: author.slice(2), content: asked[Math.floor(random() * asked.length)], classification: 'question', isQuestion: true, postedAt });
      const roll = random();
      if (roll < botRate) answers.push({ workspaceId: at.workspaceId, messageId: id, decision: 'posted', createdAt: postedAt });
      else if (roll > 0.97) answers.push({ workspaceId: at.workspaceId, messageId: id, decision: 'silent', createdAt: postedAt });
      else {
        answers.push({ workspaceId: at.workspaceId, messageId: id, decision: 'escalated', createdAt: postedAt });
        escalations.push({ workspaceId: at.workspaceId, messageId: id, status: random() < 0.65 ? 'answered' : 'dismissed', createdAt: postedAt });
      }
    }
  }
  await db.communityMessage.createMany({ data: messages });
  await db.answer.createMany({ data: answers });
  await db.escalation.createMany({ data: escalations });

  const last = await db.feedbackItem.aggregate({ where: { workspaceId: at.workspaceId }, _max: { number: true } });
  const first = (last._max.number ?? 0) + 1;
  const titles: [string, 'bug' | 'request'][] = [
    ['Login loops back to the sign-in page after the 4.2 update', 'bug'],
    ['CSV export drops rows with emoji', 'bug'],
    ['Webhooks fire twice on retry', 'bug'],
    ['Add a dark mode', 'request'],
    ['Let us pick the export date format', 'request'],
    ['Add SAML for the Starter plan', 'request'],
  ];
  const items = titles.map(([title, kind], i) => ({ id: randomUUID(), workspaceId: at.workspaceId, number: first + i, kind, title, summary: `${title}.`, status: 'tracked' as const, createdAt: new Date(now.getTime() - (days - 1) * DAY) }));
  await db.feedbackItem.createMany({ data: items });
  const reports: { workspaceId: string; communityId: string; feedbackItemId: string; messageId: string; platformMessageId: string; authorId: string; authorName: string; channelId: string; threadKey: string; messageUrl: string; quote: string; createdAt: Date }[] = [];
  for (let d = days - 1; d >= 0; d--) {
    // A release 12 days ago broke sign-in: three days of reports about it.
    const burst = d >= 10 && d <= 12;
    const count = burst ? Math.round((6 + random() * 5) * scale) : random() < 0.45 ? 0 : Math.round((1 + random() * 2) * scale);
    for (let i = 0; i < count; i++) {
      const item = burst && random() < 0.85 ? items[0] : items[Math.floor(random() * items.length)];
      const key = randomUUID();
      reports.push({ workspaceId: at.workspaceId, communityId: at.communityId, feedbackItemId: item.id, messageId: `hist-r-${key}`, platformMessageId: `hist-r-${key}`, authorId: `u-hist-${Math.floor(random() * 400)}`, authorName: 'member', channelId: at.channelId, threadKey: key, messageUrl: 'https://discord.com/channels/1/2/3', quote: item.title, createdAt: new Date(now.getTime() - d * DAY - Math.floor(random() * 8 * 3_600_000)) });
    }
  }
  await db.feedbackReport.createMany({ data: reports });
  for (const item of items) await db.feedbackItem.update({ where: { id: item.id }, data: { reporterCount: reports.filter((r) => r.feedbackItemId === item.id).length } });
}

/** A community that was just added: nothing read, nothing taught, no docs. */
export async function seedEmpty(sim: Sim, founderUserId: string): Promise<string> {
  const g = await sim.guild(EMPTY_NAME, {}, 'g-quiet');
  await claimIfUnowned(sim.ctx, g.workspaceId, founderUserId);
  return g.workspaceId;
}

export const FRESH_NAME = 'Maple Makers';
/** A real-looking Discord id: the API takes only snowflakes. */
export const FRESH_GUILD = '444444444444444444';

/**
 * A founder's Discord server the bot isn't in yet, for walking through the whole start as a new
 * founder (DEMO_FRESH=1): the server and its channels, with them as its manager. The bot joins
 * only when they "add" it through the demo's stand-in for Discord's invite page (demoServer.ts).
 */
export function prepareFresh(sim: Sim, founderDiscordId: string): void {
  sim.discord.addGuild(FRESH_GUILD);
  for (const name of ['welcome', 'general', 'help', 'bug-reports', 'feature-requests', 'announcements', 'off-topic']) sim.discord.addChannel(FRESH_GUILD, name);
  sim.discord.addMember(FRESH_GUILD, founderDiscordId, 'New founder', { manage: true });
}
