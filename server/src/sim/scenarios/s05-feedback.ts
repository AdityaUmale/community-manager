import assert from 'node:assert/strict';
import { setAlwaysCreate } from '../../core/issues';
import type { Scenario } from '../types';

export const BUG_A = 'Bug: replaying dead letter jobs from the dashboard only replays 100 jobs, the rest stay stuck in the dead letter queue';
export const BUG_A2 = 'dead letter replay from the dashboard only replays 100 jobs and the rest stay stuck in the dead letter queue, bug?';

export const s05: Scenario = {
  id: 'S5',
  title: 'Bug report → card → Create issue (Linear)',
  live: true,
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed');
    const u = sim.user(g, 'u-nina', 'nina');
    await sim.say(g, u, g.feedback, BUG_A);
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(item.kind, 'bug');
    const card = await sim.card(g, 'new_feedback');
    // A member without Manage Server can't approve.
    const denied = await sim.click(g, card, 'create', undefined, u);
    assert.equal(denied.ok, false);
    assert.match(denied.message, /Manage Server/);
    assert.equal(sim.linear.issues.size, 0);
    const res = await sim.click(g, card, 'create');
    assert.ok(res.ok, res.message);
    const issue = sim.linear.only();
    assert.match(issue.body, /dead letter/i, 'issue quotes the report');
    assert.match(issue.body, /discord\.com\/channels/, 'issue links back to Discord');
    assert.match(issue.body, /Reported by 1 person/);
    assert.equal(issue.customerNeeds.length, 1, 'one Linear customer need per reporter');
    const linked = await sim.db.linkedIssue.findFirstOrThrow({ where: { feedbackItemId: item.id } });
    assert.equal(linked.identifier, issue.identifier);
    assert.equal((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: item.id } })).status, 'tracked');
    const cardMsg = sim.discord.cardMessages(g.guildId).find((m) => m.embeds[0]?.title.includes(`#${item.number}`));
    assert.ok(cardMsg?.embeds[0].title.startsWith('✅'), 'card shows the issue');
    assert.ok(cardMsg?.embeds[0].fields.some((f) => f.value.includes(issue.identifier)));
    // Double click does nothing.
    const again = await sim.click(g, card, 'create');
    assert.equal(again.ok, false);
    assert.equal(sim.linear.issues.size, 1);
  },
};

export const s06: Scenario = {
  id: 'S6',
  title: 'Same bug from a second user in another channel → +1, no new card',
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed');
    const [a, b] = [sim.user(g, 'u-a', 'ana'), sim.user(g, 'u-b', 'ben')];
    const first = await sim.say(g, a, g.feedback, BUG_A);
    await sim.say(g, b, g.general, BUG_A2);
    const items = await sim.db.feedbackItem.findMany({ where: { workspaceId: g.workspaceId } });
    assert.equal(items.length, 1, 'merged into one item');
    assert.equal(items[0].reporterCount, 2);
    assert.equal((await sim.cards(g, 'new_feedback')).length, 1, 'no second card');
    assert.equal((await sim.cards(g, 'merge_suggestion')).length, 0);
    // The open card was refreshed with the new count.
    const card = await sim.card(g, 'new_feedback');
    const msg = sim.discord.cardMessages(g.guildId).find((m) => m.embeds[0]?.title.includes(`#${items[0].number}`));
    assert.ok(msg?.embeds[0].fields.some((f) => f.name === 'Reporters' && f.value === '2'), 'card shows 2 reporters');
    assert.equal(card.status, 'open');

    // "same" as a reply and "+1" right after count those members too, silently.
    const [cy, dan, eve] = [sim.user(g, 'u-c', 'cy'), sim.user(g, 'u-d', 'dan'), sim.user(g, 'u-e', 'eve')];
    const posts = sim.publicIn(g).length;
    const classifies = () => sim.fakeLlm?.calls.filter((c) => c.schemaName === 'classify').length ?? 0;
    const classified = classifies();
    await sim.say(g, cy, g.feedback, 'same', { replyTo: first.id });
    await sim.say(g, dan, g.feedback, '+1');
    // Not counted: the reporter's own "same here", and a "same" under something that isn't a report.
    await sim.say(g, a, g.feedback, 'same here');
    const chat = await sim.say(g, b, g.general, 'the new dashboard looks great');
    await sim.say(g, eve, g.general, 'same', { replyTo: chat.id });
    const item = await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: items[0].id }, include: { reports: true } });
    assert.equal(item.reporterCount, 4, 'cy and dan count as affected');
    assert.deepEqual(item.reports.map((r) => r.authorId).sort(), [a, b, cy, dan].sort());
    assert.equal(item.reports.find((r) => r.authorId === cy)?.threadKey, item.reports.find((r) => r.authorId === a)?.threadKey, 'one "it shipped" reply covers ana and cy');
    assert.equal(await sim.db.feedbackItem.count({ where: { workspaceId: g.workspaceId } }), 1);
    assert.equal(sim.publicIn(g).length, posts, 'the bot replies to none of them');
    assert.equal(classifies(), classified + 1, 'only "the new dashboard looks great" went to the model');
    const refreshed = sim.discord.cardMessages(g.guildId).find((m) => m.embeds[0]?.title.includes(`#${items[0].number}`));
    assert.ok(refreshed?.embeds[0].fields.some((f) => f.name === 'Reporters' && f.value === '4'), 'card shows 4 reporters');
  },
};

export const s07: Scenario = {
  id: 'S7',
  title: 'Grey-zone report → the merge judge attaches it, no card',
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed');
    const [a, b] = [sim.user(g, 'u-a', 'ana'), sim.user(g, 'u-b', 'ben')];
    await sim.say(g, a, g.feedback, BUG_A);
    await sim.say(g, b, g.general, 'the dead letter queue replay seems broken, only 100 jobs went back to the queue');
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(await sim.db.feedbackItem.count({ where: { workspaceId: g.workspaceId } }), 1, 'attached, not a new item');
    assert.equal(item.reporterCount, 2);
    assert.equal((await sim.cards(g, 'merge_suggestion')).length, 0, 'the founder is not asked');
  },
};

export const s19: Scenario = {
  id: 'S19',
  title: 'Question about an already-tracked bug → "known issue" answer',
  async run(sim) {
    const g = await sim.guild();
    await sim.docsSource(g);
    await sim.connect(g, 'linear', 'linear_completed');
    const a = sim.user(g, 'u-a', 'ana');
    await sim.say(g, a, g.feedback, BUG_A);
    await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
    const issue = sim.linear.only();
    const b = sim.user(g, 'u-b', 'ben');
    await sim.say(g, b, g.help, 'is anyone else seeing the dead letter replay bug where only 100 jobs replay and the rest stay stuck?');
    const posts = sim.publicIn(g).filter((p) => p.content.includes('already tracking'));
    assert.equal(posts.length, 1, 'answered as a known issue');
    assert.doesNotMatch(posts[0].content, new RegExp(issue.identifier), 'in plain words, without the issue number');
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(item.reporterCount, 2, 'the report is attached too');
    // A5: new reports on a tracked item become one batched issue comment a day.
    await sim.queue.enqueue('issues.comment_batch', {});
    await sim.drain();
    assert.equal(issue.comments.length, 1);
    assert.match(issue.comments[0], /\+1 more report from Discord/);
    await sim.queue.enqueue('issues.comment_batch', {});
    await sim.drain();
    assert.equal(issue.comments.length, 1, 'each report is commented once');
  },
};

export const s20: Scenario = {
  id: 'S20',
  title: 'Always-create grant → issue without a card; revoking restores cards',
  async run(sim) {
    const g = await sim.guild();
    const conn = await sim.connect(g, 'linear', 'linear_completed');
    const a = sim.user(g, 'u-a', 'ana');
    await sim.say(g, a, g.feedback, BUG_A);
    const first = await sim.card(g, 'new_feedback');
    await sim.click(g, first, 'create');
    const grant = await sim.click(g, first, 'always_create');
    assert.ok(grant.ok, grant.message);
    assert.equal((await sim.db.trackerConnection.findUniqueOrThrow({ where: { id: conn.id } })).alwaysCreate, true);

    await sim.say(g, a, g.feedback, 'Bug: the cron schedule editor crashes with an error when the timezone field is empty');
    assert.equal(sim.linear.issues.size, 2, 'second issue created automatically');
    assert.equal((await sim.cards(g, 'new_feedback')).length, 1, 'no card for the auto-created item');
    assert.equal((await sim.cards(g, 'info')).length, 1, 'info card instead');

    await setAlwaysCreate(sim.ctx, conn.id, false, sim.founder);
    await sim.say(g, a, g.feedback, 'Bug: webhook signature verification fails with an error for payloads containing emoji');
    assert.equal(sim.linear.issues.size, 2);
    assert.equal((await sim.cards(g, 'new_feedback')).length, 2, 'cards are back');
  },
};

export const s30: Scenario = {
  id: 'S30',
  title: 'Automatic filing (the default): a report the team already tracks goes on that issue; new ones are filed; a flood gets cards',
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed', null, { auto: true });
    const team = await sim.linear.fileDirectly('Dead letter replay from the dashboard only replays 100 jobs', 'Replaying dead letter jobs stops after 100 jobs; the rest stay stuck in the dead letter queue.');
    const a = sim.user(g, 'u-a', 'ana');

    await sim.say(g, a, g.feedback, BUG_A);
    assert.equal(sim.linear.issues.size, 1, 'no duplicate of the issue the team filed');
    assert.equal(team.comments.length, 1, 'the report is added to it');
    assert.match(team.comments[0], /Reported by 1 person/);
    assert.equal(team.customerNeeds.length, 1);
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(item.status, 'tracked');
    assert.equal((await sim.db.linkedIssue.findUniqueOrThrow({ where: { feedbackItemId: item.id } })).identifier, team.identifier);
    assert.equal((await sim.cards(g, 'new_feedback')).length, 0, 'nothing to approve');
    const [linkedNote] = await sim.cards(g, 'info');
    assert.match((linkedNote.view as { description: string }).description, /Already tracked as \[LIN-1\]/);

    await sim.say(g, a, g.feedback, 'Bug: the cron schedule editor crashes with an error when the timezone field is empty');
    assert.equal(sim.linear.issues.size, 2, 'a new problem is filed');
    const filed = [...sim.linear.issues.values()][1];
    assert.match(filed.body, /cron schedule editor/);
    assert.match(((await sim.cards(g, 'info'))[1].view as { description: string }).description, /Filed as \[LIN-2\]/);

    // One member can't flood the tracker: past the hourly cap their reports wait for approval.
    await sim.say(g, a, g.feedback, 'Bug: webhook signature verification fails with an error for payloads containing emoji');
    assert.equal(sim.linear.issues.size, 3);
    await sim.say(g, a, g.feedback, 'Bug: the billing page crashes on Safari when the invoice list is empty');
    assert.equal(sim.linear.issues.size, 3, 'capped');
    assert.equal((await sim.cards(g, 'new_feedback')).length, 1, 'a card instead');

    // When the open-issue check fails, the issue is still filed.
    const b = sim.user(g, 'u-b', 'ben');
    sim.linear.failReads = 1;
    await sim.say(g, b, g.feedback, 'Bug: exporting metrics to CSV crashes with an error when a job name has a comma');
    assert.equal(sim.linear.issues.size, 4, 'a failed duplicate check still files the issue');
  },
};

export const s25: Scenario = {
  id: 'S25',
  title: 'Tracker connected without a team → the only team is used; with several, the card says to choose',
  async run(sim) {
    const g = await sim.guild();
    const conn = await sim.connect(g, 'linear', 'linear_completed');
    await sim.db.trackerConnection.update({ where: { id: conn.id }, data: { destination: {} } });
    const u = sim.user(g, 'u-nina', 'nina');

    // Several teams and none chosen: a clear message instead of a tracker error.
    sim.linear.destinations = [{ id: 'team-eng', name: 'Engineering' }, { id: 'team-ops', name: 'Ops' }];
    await sim.say(g, u, g.feedback, BUG_A);
    const blocked = await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
    assert.equal(blocked.ok, false);
    assert.match(blocked.message, /Choose a Linear team for new issues in Setup/);
    assert.equal(sim.linear.issues.size, 0);

    // One team: it's used and saved.
    sim.linear.destinations = [{ id: 'team-eng', name: 'Engineering' }];
    const res = await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
    assert.ok(res.ok, res.message);
    assert.equal(sim.linear.issues.size, 1);
    const saved = await sim.db.trackerConnection.findUniqueOrThrow({ where: { id: conn.id } });
    assert.deepEqual(saved.destination, { teamId: 'team-eng' }, 'the team is kept for next time');
  },
};

export const s26: Scenario = {
  id: 'S26',
  title: 'Bug reports and requests get a one-line reply where the bot may talk; tracked ones say so without a number',
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed');
    const [ana, ben, cy, dee] = ['u-ana', 'u-ben', 'u-cy', 'u-dee'].map((u) => sim.user(g, u, u.slice(2)));
    const repliesTo = (id: string) => sim.publicIn(g).filter((p) => p.replyTo === id);

    // In an answer channel: a bug and a request each get a reply; the feedback card is made as before.
    const bug = await sim.say(g, ana, g.help, 'the dashboard crashes with a 500 error when I open the dead letter page');
    assert.match(repliesTo(bug.id)[0]?.content ?? '', /Thanks for reporting this\. I've passed it to the team\./);
    // An hour apart: a report soon after a written thanks in the same channel gets a reaction instead (S37).
    const hourLater = () => sim.clock.advance(61 * 60_000);
    hourLater();
    const idea = await sim.say(g, ben, g.help, 'please add support for Ruby workers, would be great for our Rails app');
    assert.match(repliesTo(idea.id)[0]?.content ?? '', /Thanks for the idea!/);
    assert.equal((await sim.cards(g, 'new_feedback')).length, 2);

    // A read channel the bot doesn't answer in stays quiet.
    const quiet = await sim.say(g, cy, g.feedback, 'the CLI crashes with an error when I run hopper dev on windows');
    assert.equal(repliesTo(quiet.id).length, 0, 'no reply outside answer channels');

    // Once the team files the issue, the next report hears that it's tracked, without the issue number.
    const bugReport = await sim.db.feedbackReport.findFirstOrThrow({ where: { platformMessageId: bug.id } });
    const bugCard = await sim.db.approvalCard.findFirstOrThrow({ where: { kind: 'new_feedback', refId: bugReport.feedbackItemId } });
    await sim.click(g, bugCard, 'create');
    const issue = sim.linear.only();
    hourLater();
    const again = await sim.say(g, cy, g.help, 'the dashboard crashes with a 500 error when I open the dead letter page');
    assert.match(repliesTo(again.id)[0]?.content ?? '', /^Thanks, the team is already tracking this\./);
    assert.doesNotMatch(repliesTo(again.id)[0]?.content ?? '', new RegExp(issue.identifier));

    // A report the bot answers (it also asks something) gets that answer, not a second reply.
    hourLater();
    const asked = await sim.say(g, dee, g.help, 'is anyone else seeing the dashboard crash with a 500 error on the dead letter page?');
    assert.equal(repliesTo(asked.id).length, 1);
    assert.match(repliesTo(asked.id)[0].content, /already tracking/);

    // A run of reports: one written thanks, then reactions, not a wall of the same sentence.
    hourLater();
    const flood = [];
    // Six different requests: a repeat of the same one within half an hour gets no second acknowledgement anyway.
    const wishes = ['python workers for background jobs', 'a dark theme in the dashboard', 'csv export of failed jobs', 'slack alerts when a queue stalls', 'single sign-on with okta', 'an android app to watch queues'];
    for (const wish of wishes) flood.push(await sim.say(g, ben, g.help, `please add ${wish}, would be great`));
    assert.equal(flood.filter((m) => repliesTo(m.id).length).length, 1, 'only the first is thanked in words');
    // The sixth lands on the first one's item (the fake embedder's words overlap), and one item is acknowledged once.
    assert.equal(flood.filter((m) => sim.discord.reactions.some((r) => r.messageId === m.id)).length, 4, 'the rest get 👀');

    // The same member repeating the same request moments later isn't thanked twice.
    const eve = sim.user(g, 'u-eve', 'eve');
    const first = await sim.say(g, eve, g.help, 'please add a toggle for the classic queue view, would be great');
    const repeat = await sim.say(g, eve, g.help, 'please add a toggle for the classic queue view, would be great!!');
    assert.equal(repliesTo(first.id).length + sim.discord.reactions.filter((r) => r.messageId === first.id).length, 1);
    assert.equal(repliesTo(repeat.id).length + sim.discord.reactions.filter((r) => r.messageId === repeat.id).length, 0, 'one acknowledgement for the same report');
    assert.ok(await sim.db.feedbackReport.findFirst({ where: { platformMessageId: repeat.id } }), 'the repeat is still attached to the item');

    // "same" as a reply to the bot's "Thanks for reporting this" counts on ana's bug, and the bot stays quiet.
    const fay = sim.user(g, 'u-fay', 'fay');
    const same = await sim.say(g, fay, g.help, 'same', { replyTo: repliesTo(bug.id)[0].id });
    assert.equal(repliesTo(same.id).length, 0, 'nothing to answer');
    const bugItem = await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: bugReport.feedbackItemId }, include: { reports: true } });
    assert.ok(bugItem.reports.some((r) => r.authorId === fay), 'fay counts as affected');
  },
};

export const s31: Scenario = {
  id: 'S31',
  title: 'Screenshots, PDFs and log files are read: an @mention with only a screenshot of an error is filed as a bug, a feature list in a PDF is filed with the list',
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed', null, { auto: true });
    const alex = sim.user(g, 'u-alex', 'Alex');
    const bot = sim.discord.botUserId;
    const imageReads = () => sim.fakeLlm?.calls.filter((c) => c.schemaName === 'attachment').length ?? 0;
    const stored = (id: string) => sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId, platformMessageId: id } });
    const screenshot = (body: string) => [{ name: 'Screenshot 2026-10-26.png', contentType: 'image/png', body }];

    // The message says nothing but the @mentions; the screenshot is the report.
    const tagged = await sim.say(g, alex, g.general, `<@${bot}> <@u-founder>`, {
      files: screenshot('All three handoffs still failed with "The addressed agent is no longer a member of this room." A room-routing error in the bot.'),
    });
    const m1 = await stored(tagged.id);
    assert.match(m1.attachmentText ?? '', /^\[Attached image "Screenshot 2026-10-26.png"\]\nAll three handoffs still failed/);
    assert.equal(m1.classification, 'bug', 'triaged from what the screenshot shows');
    assert.equal(sim.linear.issues.size, 1);
    assert.match(sim.linear.only().body, /no longer a member of this room/, 'the issue carries the screenshot text');
    const reply = sim.publicIn(g, g.general).find((p) => p.replyTo === tagged.id);
    assert.ok(reply, 'the member hears back');
    assert.doesNotMatch(reply.content, /Ask me anything/, 'not a greeting');

    // A screenshot alone in a channel the bot reads is filed too, without a public reply there.
    const silent = await sim.say(g, alex, g.feedback, '', { files: screenshot('Error 500: Internal Server Error when saving the webhook settings page') });
    assert.equal((await stored(silent.id)).classification, 'bug');
    assert.equal(sim.linear.issues.size, 2);

    // A meme is read but filed as nothing.
    const meme = await sim.say(g, alex, g.general, 'mood', { files: screenshot('A photo of a cat wearing sunglasses.') });
    assert.equal((await stored(meme.id)).classification, 'other');
    assert.equal(sim.linear.issues.size, 2);

    // A log file is read as it is, without the model.
    const before = imageReads();
    const log = await sim.say(g, alex, g.help, 'anyone know what this means', { files: [{ name: 'worker.log', contentType: 'text/plain; charset=utf-8', body: "TypeError: Cannot read properties of undefined (reading 'queue')" }] });
    assert.match((await stored(log.id)).attachmentText ?? '', /^\[Attached file "worker.log"\]\nTypeError/);
    assert.equal(imageReads(), before);

    // The team's screenshots are never read. Files the bot can't read are noted by name, without the model.
    const team = await sim.say(g, sim.founder, g.general, 'look at this', { files: screenshot('Our new dashboard') });
    assert.equal((await stored(team.id)).attachmentText, null);
    const zip = await sim.say(g, alex, g.general, 'here are my files', { files: [{ name: 'logs.zip', contentType: 'application/zip', body: 'PK' }] });
    const zipped = await stored(zip.id);
    assert.equal(zipped.attachmentText, '[Attached file "logs.zip", not opened]');
    assert.equal((zipped.attachments as { opened?: boolean }[])[0].opened, false, 'marked as not opened');
    assert.equal(imageReads(), before);

    // From production: "Feature list request" with the list in a PDF got "What would you use it for?".
    // The PDF is read, so the request is filed with the list and the member just gets thanks.
    const pdf = await sim.say(g, alex, g.help, 'feature request 😄', {
      files: [{ name: 'Hopper vs Rival - Comparison.pdf', contentType: 'application/pdf', body: 'A comparison with another bot. Rival has scheduled posts, voice replies and image generation; Hopper has none of them.' }],
    });
    const pdfMsg = await stored(pdf.id);
    assert.match(pdfMsg.attachmentText ?? '', /^\[Attached file "Hopper vs Rival - Comparison.pdf"\]\nA comparison with another bot/);
    assert.equal(imageReads(), before + 1, 'the PDF went to the model');
    assert.equal(pdfMsg.classification, 'request');
    assert.ok(pdfMsg.detailed, 'the PDF holds the details');
    assert.equal(sim.linear.issues.size, 3);
    assert.match([...sim.linear.issues.values()].at(-1)!.body, /scheduled posts, voice replies/, 'the issue carries the list');
    const pdfReplies = sim.publicIn(g, g.help).filter((p) => p.replyTo === pdf.id);
    assert.equal(pdfReplies.length, 1);
    assert.match(pdfReplies[0].content, /Thanks for the idea! I've passed it to the team/);

    // A short report with a file the bot can't open (a screen recording) is filed, not asked about: the team can open it.
    sim.fakeLlm?.override('classify', () => ({ type: 'bug', isQuestion: false, summary: 'A bug shown in a screen recording', factCandidate: false, detailed: false, questions: [], searchQueries: [] }));
    const video = await sim.say(g, alex, g.help, 'found a bug', { files: [{ name: 'recording.mp4', contentType: 'video/mp4', body: 'not a real video' }] });
    sim.fakeLlm?.overrides.delete('classify');
    assert.equal((await stored(video.id)).attachmentText, '[Attached file "recording.mp4", not opened]');
    // Filed for approval: Alex is past the automatic issues allowed per member an hour.
    assert.ok(await sim.db.feedbackReport.findFirst({ where: { messageId: (await stored(video.id)).id } }), 'filed');

    // A video alone is as trivial as an emoji: it costs no model call.
    const classifies = () => sim.fakeLlm?.calls.filter((c) => c.schemaName === 'classify').length ?? 0;
    const beforeGif = classifies();
    const gif = await sim.say(g, alex, g.general, '', { files: [{ name: 'party.mp4', contentType: 'video/mp4', body: 'not a real video' }] });
    assert.equal((await stored(gif.id)).classification, 'other');
    assert.equal(classifies(), beforeGif, 'not classified by the model');

    // A bug report in reply to another member is filed and acknowledged, though nothing in it is answered.
    const praise = await sim.say(g, sim.user(g, 'u-bo', 'Bo'), g.help, 'Hopper has been brilliant for our team');
    const same = await sim.say(g, sim.user(g, 'u-cy', 'Cy'), g.help, 'same crash for me when I export a big board, any fix?', { replyTo: praise.id });
    const sameReplies = sim.publicIn(g, g.help).filter((p) => p.replyTo === same.id);
    // Said to another member, so the thanks is a reaction rather than a reply in their conversation.
    assert.equal(sameReplies.length, 0);
    assert.deepEqual(sim.discord.reactions.filter((r) => r.messageId === same.id).map((r) => r.emoji), ['👀'], 'acknowledged');
    assert.equal((await sim.db.answer.findUniqueOrThrow({ where: { messageId: (await stored(same.id)).id } })).reason, 'to_another_member');
    // Thanked with a reaction (the PDF was thanked in words moments before), and not asked what happened.
    assert.equal(sim.publicIn(g, g.help).filter((p) => p.replyTo === video.id).length, 0, 'no question about what happened');
    assert.deepEqual(sim.discord.reactions.filter((r) => r.messageId === video.id).map((r) => r.emoji), ['👀']);
  },
};

export const s32: Scenario = {
  id: 'S32',
  title: 'A vague bug report gets a question, not an issue; the answer is filed with it, with sections and the conversation',
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed', null, { auto: true });
    const alex = sim.user(g, 'u-alex', 'Alex');
    const bot = sim.discord.botUserId;
    const stored = (id: string) => sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId, platformMessageId: id } });
    const repliesTo = (id: string) => sim.publicIn(g).filter((p) => p.replyTo === id);

    // A vague @mention in a channel the bot doesn't read: it asks what happened and files nothing.
    const vague = await sim.say(g, alex, g.offtopic, `<@${bot}> your tool is so broken guys`);
    assert.equal((await stored(vague.id)).detailed, false);
    const [ask] = repliesTo(vague.id);
    assert.match(ask.content, /what were you doing, and what happened\?/, 'a question, not a greeting or a thank-you');
    assert.equal(repliesTo(vague.id).length, 1);
    assert.equal(sim.linear.issues.size, 0, 'nothing filed yet');

    // Alex answers with a Discord reply to the bot, without an @mention: it's in scope, and the conversation is read.
    const answer = await sim.say(g, alex, g.offtopic, 'It crashes with the error "Invalid URL" when I switch servers on v0.1.127, Windows 11', { replyTo: ask.id });
    const m = await stored(answer.id);
    assert.equal(m.mentionedBot, true, 'a reply to the bot counts as talking to it');
    assert.match(m.context ?? '', /^Alex: <@bot-1> your tool is so broken guys\n\(the message being replied to\) This bot: Sorry about that!/);
    assert.equal(sim.linear.issues.size, 1);
    const issue = sim.linear.only();
    assert.match(issue.body, /^\*\*What happened\*\*\n/);
    assert.match(issue.body, /\*\*Error\*\*\n```\nInvalid URL\n```/);
    assert.match(issue.body, /\*\*Environment\*\*\nv0\.1\.127, Windows 11/);
    assert.match(issue.body, /> @\u200bcm-bot your tool is so broken guys\n[\s\S]*> It crashes/, 'both messages are quoted, in order');
    assert.doesNotMatch(issue.body, /<@/, 'mentions read as names');
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(item.reporterCount, 1);
    assert.match(repliesTo(answer.id)[0].content, /passed it to the team|tracking this/);

    // The bot asks once per conversation. A second vague message that doesn't answer it is kept with the first
    // as a card for the team: no second question, no reply, and nothing filed until the team says yes.
    const ben = sim.user(g, 'u-ben', 'Ben');
    const first = await sim.say(g, ben, g.help, 'export is broken again');
    assert.equal(repliesTo(first.id).length, 1);
    const second = await sim.say(g, ben, g.help, 'still broken lol');
    assert.equal(repliesTo(second.id).length, 0);
    assert.equal(sim.linear.issues.size, 1, 'not filed automatically');
    const kept = await sim.db.feedbackReport.findFirstOrThrow({ where: { platformMessageId: second.id }, include: { item: { include: { reports: true } } } });
    assert.equal(kept.item.status, 'pending_approval');
    assert.deepEqual(kept.item.reports.map((r) => r.platformMessageId).sort(), [first.id, second.id].sort(), 'both messages on one card');

    // Where the bot can't talk, a vague report is neither asked about nor filed.
    const cara = sim.user(g, 'u-cara', 'Cara');
    const quiet = await sim.say(g, cara, g.feedback, 'this is broken again');
    assert.equal(repliesTo(quiet.id).length, 0);
    assert.equal(sim.linear.issues.size, 1);
  },
};

export const s37: Scenario = {
  id: 'S37',
  title: 'In a conversation the bot keeps opinions as cards, reacts instead of repeating its thanks, and backs off when told',
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed', null, { auto: true });
    const enzo = sim.user(g, 'u-enzo', 'Enzo');
    const rocket = sim.user(g, 'u-rocket', 'Rocket');
    const dana = sim.user(g, 'u-dana', 'Dana');
    const stored = (id: string) => sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId, platformMessageId: id } });
    const repliesTo = (id: string) => sim.publicIn(g).filter((p) => p.replyTo === id);
    const reactedTo = (id: string) => sim.discord.reactions.filter((r) => r.messageId === id).map((r) => r.emoji);
    const minutes = (n: number) => sim.clock.advance(n * 60_000);

    // The first report in a conversation is thanked in words.
    const sandbox = await sim.say(g, enzo, g.help, 'Bug: the browser tool fails to start on cloud servers because AppArmor blocks the sandbox');
    assert.match(repliesTo(sandbox.id)[0]?.content ?? '', /Thanks for reporting this/);
    assert.equal(sim.linear.issues.size, 1);
    minutes(1);

    // An opinion given to another member is kept for the team as a card: no reply, no reaction, not filed on its own.
    const opinion = await sim.say(g, rocket, g.help, 'tbh this app is broken all over the place, it needs a full regression test', { replyTo: sandbox.id });
    const m = await stored(opinion.id);
    assert.equal(m.classification, 'bug');
    assert.equal(m.remark, true, 'an opinion to another member, not a report to the team');
    assert.equal(repliesTo(opinion.id).length, 0, 'no "passed it to the team" in the middle of a conversation');
    assert.deepEqual(reactedTo(opinion.id), []);
    assert.equal(sim.linear.issues.size, 1, 'not filed automatically');
    const report = await sim.db.feedbackReport.findFirstOrThrow({ where: { messageId: m.id }, include: { item: true } });
    assert.equal(report.item.status, 'pending_approval', 'waits on a card for the team');
    assert.equal(await sim.db.feedbackReport.count({ where: { feedbackItemId: report.feedbackItemId } }), 1, 'not attached to the other report');
    minutes(1);

    // A vague complaint in reply to another member isn't asked "what happened?" in their conversation: kept as a card.
    const vagueReply = await sim.say(g, dana, g.help, 'broken again ugh', { replyTo: sandbox.id });
    assert.equal((await stored(vagueReply.id)).detailed, false);
    assert.equal(repliesTo(vagueReply.id).length, 0);
    assert.deepEqual(reactedTo(vagueReply.id), []);
    assert.ok(await sim.db.feedbackReport.findFirst({ where: { platformMessageId: vagueReply.id } }), 'kept for the team');
    assert.equal(sim.linear.issues.size, 1);
    minutes(1);

    // Told off, the bot says nothing back, and from then on reacts instead of writing.
    const pushback = await sim.say(g, rocket, g.help, "I didn't ask you to pass it to the team, I'm having a convo here");
    assert.equal(repliesTo(pushback.id).length, 0);
    minutes(1);
    const signOut = await sim.say(g, rocket, g.help, 'Bug: the sign out button does nothing on a self hosted server');
    assert.equal(repliesTo(signOut.id).length, 0, 'no second copy of the thanks');
    assert.deepEqual(reactedTo(signOut.id), ['👀']);
    assert.equal(sim.linear.issues.size, 2, 'still filed');

    // A new report long after, outside any conversation: words again.
    minutes(61);
    const export1 = await sim.say(g, dana, g.help, 'Bug: exporting a workspace to PDF crashes with error 500 for large notebooks');
    assert.match(repliesTo(export1.id)[0]?.content ?? '', /Thanks for reporting this/);
    // Said straight to the bot, as a reply, it's still not answered: an apology would be one more reply.
    const toldOff = await sim.say(g, dana, g.help, 'nobody asked you', { replyTo: repliesTo(export1.id)[0].id });
    assert.equal((await stored(toldOff.id)).mentionedBot, true);
    assert.equal(repliesTo(toldOff.id).length, 0);
    // Dana told the bot off, so her reports are reactions for a while anyway; Enzo's shows the hour rule.
    // Another report within the hour: a reaction.
    minutes(2);
    const export2 = await sim.say(g, enzo, g.help, 'Bug: the calendar widget shows the wrong timezone after daylight saving changes');
    assert.equal(repliesTo(export2.id).length, 0);
    assert.deepEqual(reactedTo(export2.id), ['👀']);

    // The member who pushed back still gets reactions only, for a few hours.
    minutes(61);
    const later = await sim.say(g, rocket, g.help, 'Bug: uploading an avatar image fails with a timeout on slow connections');
    assert.equal(repliesTo(later.id).length, 0);
    assert.deepEqual(reactedTo(later.id), ['👀']);
    minutes(3 * 60);
    const muchLater = await sim.say(g, rocket, g.help, 'Bug: search results never include archived notebooks even with the filter on');
    assert.match(repliesTo(muchLater.id)[0]?.content ?? '', /Thanks for reporting this/, 'words again once the pushback is hours old');

    // Where the bot may not react, the thanks goes out as text.
    sim.discord.reactionsAllowed = false;
    minutes(2);
    const noReact = await sim.say(g, dana, g.help, 'Bug: keyboard shortcuts stop working after switching tabs in the editor');
    assert.equal(reactedTo(noReact.id).length, 0);
    assert.match(repliesTo(noReact.id)[0]?.content ?? '', /Thanks for reporting this/);

    // An opinion said to the bot is a report like any other.
    sim.discord.reactionsAllowed = true;
    minutes(4 * 60);
    const toBot = await sim.say(g, dana, g.help, `<@${sim.discord.botUserId}> tbh the editor is broken all over, it needs a regression test`, { mentionsBot: true });
    assert.equal((await stored(toBot.id)).mentionedBot, true);
    assert.equal(repliesTo(toBot.id).length, 1, 'answered when addressed');
  },
};
