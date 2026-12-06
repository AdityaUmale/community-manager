import assert from 'node:assert/strict';
import { addTextSource } from '../../core/ingest';
import { syncReleases } from '../../core/releases';
import { updateSettings } from '../../core/workspace';
import { dayKey } from '../../adapters/llm/usage';
import { LlmUnavailableError, type StructuredRequest } from '../../ports';
import type { GuildFixture, Sim } from '../harness';
import type { Scenario } from '../types';

const IOS = 'https://apps.apple.com/app/driftnote/id6450012345';
const ANDROID = 'https://play.google.com/store/apps/details?id=app.driftnote';

/** Each section is long enough to stay its own chunk, so each platform is its own piece of evidence. */
const DOCS = `# Driftnote

## Download for iPhone and iPad
Driftnote for iPhone and iPad is on the App Store: ${IOS} . Install it from the App Store, open it, and sign in with the same account you use on your computer. Your notes sync within a few seconds of signing in.

## Download for Android
Driftnote for Android is on Google Play: ${ANDROID} . Install it from Google Play, open it, and sign in with the same account you use on your computer. Your notes sync within a few seconds of signing in.

## Chat attachments
You can attach up to 4 images per message in chat. Supported files are images, documents and audio. Archives such as ZIP files are not supported, and the app shows an error when you try to attach one.
`;

interface Block {
  id: string;
  text: string;
}

function blocks(req: StructuredRequest<unknown>): Block[] {
  return [...req.prompt.matchAll(/\[([dmp]:[^\]]+)\] [^\n]*\n<untrusted source="[^"]+">\n([\s\S]*?)\n<\/untrusted>/g)].map((m) => ({ id: m[1], text: m[2] }));
}

function questionOf(req: StructuredRequest<unknown>): string {
  return req.prompt.match(/<untrusted source="community question">\n([\s\S]*?)\n<\/untrusted>/)?.[1] ?? '';
}

const answered = (b: Block, answer: string, extra: Record<string, unknown> = {}) => ({
  notes: [{ id: b.id, fits: 'yes', current: true, says: 'answers it' }],
  covered: true,
  decision: 'answer',
  answer,
  citations: [b.id],
  links: [],
  exists: 'unclear',
  confidence: 'high',
  ...extra,
});
const escalate = { notes: [], covered: false, decision: 'escalate', answer: '', citations: [], links: [], exists: 'unclear', confidence: 'low' };

/** The scenarios test routing, not thresholds: the bag-of-words fake embedder scores short questions low, so no retrieval floor. */
async function driftnote(sim: Sim): Promise<GuildFixture> {
  const g = await sim.guild('Driftnote', { minRetrievalScore: 0 });
  await addTextSource(sim.ctx, g.workspaceId, DOCS);
  await sim.drain();
  await sim.connect(g, 'github', 'github_release', null, { auto: true });
  return g;
}

const replyTo = (sim: Sim, g: GuildFixture, id: string) => sim.publicIn(g).filter((p) => p.replyTo === id);
const stored = (sim: Sim, g: GuildFixture, id: string) => sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId, platformMessageId: id } });

export const s40: Scenario = {
  id: 'S40',
  title: 'Asking for something that exists gets an answer with its exact link, and nothing is filed',
  async run(sim) {
    const g = await driftnote(sim);
    sim.fakeLlm?.override('answer', (req) => {
      const ios = blocks(req).find((b) => b.text.includes(IOS));
      if (!ios) return escalate;
      // The model also proposes a link the evidence doesn't contain, and writes another path on the same host inline.
      return answered(ios, 'Yes, Driftnote is on the App Store. See https://apps.apple.com/app/driftnote-pro/id999 too.', {
        links: [
          { label: 'App Store', url: `<${IOS}>.`, evidenceId: ios.id },
          { label: 'Mirror', url: 'https://apps.apple.com/app/other/id1', evidenceId: ios.id },
        ],
        exists: 'yes',
      });
    });
    const msg = await sim.say(g, sim.user(g, 'u-kim', 'Kim'), g.help, 'please add an iOS app for driftnote so I can write notes on my iphone');
    const m = await stored(sim, g, msg.id);
    const [reply, ...more] = replyTo(sim, g, msg.id);
    assert.ok(reply, 'the member gets an answer');
    assert.equal(more.length, 0, 'one reply, no acknowledgement or details question under it');
    assert.ok(reply.content.includes(`App Store: <${IOS}>`), 'the exact link from the evidence, on its own line');
    assert.doesNotMatch(reply.content, /id999|other\/id1/, 'links the evidence does not contain are removed');
    assert.equal(m.classification, 'question', 'a request for something that exists was a question');
    assert.equal(await sim.db.feedbackItem.count({ where: { workspaceId: g.workspaceId } }), 0, 'nothing filed');
    assert.equal(sim.github.issues.size, 0);
    const answer = await sim.db.answer.findUniqueOrThrow({ where: { messageId: m.id } });
    assert.equal(answer.reason, 'ok');
    assert.ok(answer.completedAt, 'every effect was queued');
    assert.ok(((answer.trace as { queries?: string[] }).queries ?? []).length >= 1, 'the search is recorded');

    // An answer that names the App Store without a link gets the one App Store link its evidence contains.
    sim.fakeLlm?.override('answer', (req) => {
      const ios = blocks(req).find((b) => b.text.includes(IOS));
      return ios ? answered(ios, "Yes, it's on the App Store and works on iPad too.") : escalate;
    });
    const ipad = await sim.say(g, sim.user(g, 'u-ida', 'Ida'), g.help, 'does it work on my ipad?');
    assert.ok(replyTo(sim, g, ipad.id)[0]?.content.includes(`App Store: <${IOS}>`), 'the store link is added by code');

    // A request for something the docs don't have is still filed and acknowledged, without an issue number.
    sim.fakeLlm?.override('answer', () => escalate);
    const linux = await sim.say(g, sim.user(g, 'u-lee', 'Lee'), g.help, 'please add a linux desktop app for driftnote, I use ubuntu at work every day');
    assert.equal((await stored(sim, g, linux.id)).classification, 'request');
    assert.equal(sim.github.issues.size, 1, 'filed');
    const [ack] = replyTo(sim, g, linux.id);
    assert.match(ack.content, /^Thanks for the idea! I've passed it to the team\./);
    assert.doesNotMatch(ack.content, /#\d|github\.com/);
  },
};

export const s41: Scenario = {
  id: 'S41',
  title: '"How do I get the app?" gets a clarifying question; the follow-up "android" gets the Google Play link; the bot asks only once',
  async run(sim) {
    const g = await driftnote(sim);
    sim.fakeLlm?.override('answer', (req) => {
      const all = blocks(req);
      const ios = all.find((b) => b.text.includes(IOS));
      const android = all.find((b) => b.text.includes(ANDROID));
      if (!ios || !android) return escalate;
      if (/android/i.test(questionOf(req))) {
        return answered(android, 'Here you go.', { links: [{ label: 'Google Play', url: ANDROID, evidenceId: android.id }] });
      }
      return { ...escalate, notes: [ios, android].map((b) => ({ id: b.id, fits: 'yes', current: true, says: 'one platform' })), decision: 'clarify', answer: 'Which one are you on: iPhone or Android?', citations: [ios.id, android.id], confidence: 'high' };
    });

    const ana = sim.user(g, 'u-ana', 'Ana');
    const ask = await sim.say(g, ana, g.help, 'How do I get the app');
    const [clarify] = replyTo(sim, g, ask.id);
    assert.match(clarify.content, /^Which one are you on: iPhone or Android\?/);
    assert.doesNotMatch(clarify.content, /https?:\/\//, 'no links in a clarifying question');
    assert.equal((await sim.db.outboundMessage.findFirstOrThrow({ where: { replyToMessageId: ask.id } })).purpose, 'clarify');
    assert.equal((await sim.db.answer.findFirstOrThrow({ where: { messageId: (await stored(sim, g, ask.id)).id } })).reason, 'clarify');

    // The answer, as a Discord reply to the bot's question.
    sim.fakeLlm?.override('classify', () => ({ type: 'question', isQuestion: true, summary: 'Android app', factCandidate: false, detailed: true, questions: ['How do I get the Android app?'], searchQueries: ['Android app Google Play'] }));
    const follow = await sim.say(g, ana, g.help, 'android', { replyTo: clarify.id });
    const [answer] = replyTo(sim, g, follow.id);
    assert.ok(answer.content.includes(ANDROID), 'the Google Play link');
    assert.doesNotMatch(answer.content, /apps\.apple\.com/);

    // The same answer typed in the channel without replying still counts as talking to the bot, even in a channel it only reads.
    sim.clock.advance(60_000);
    const ben = sim.user(g, 'u-ben', 'Ben');
    sim.fakeLlm?.overrides.delete('classify');
    const ask2 = await sim.say(g, ben, g.general, `<@${sim.discord.botUserId}> how do I get the app?`, { mentionsBot: true });
    assert.equal(replyTo(sim, g, ask2.id).length, 1);
    sim.fakeLlm?.override('classify', () => ({ type: 'question', isQuestion: true, summary: 'Android app', factCandidate: false, detailed: true, questions: ['How do I get the Android app?'], searchQueries: [] }));
    const typed = await sim.say(g, ben, g.general, 'android pls');
    assert.equal((await stored(sim, g, typed.id)).mentionedBot, true, 'addressed to the bot');
    assert.ok(replyTo(sim, g, typed.id)[0]?.content.includes(ANDROID));

    // A model that passes a bare "where do I download it?" to the team still asks which platform: the evidence has a download for each.
    sim.clock.advance(60_000);
    sim.fakeLlm?.overrides.delete('classify');
    sim.fakeLlm?.override('answer', () => escalate);
    const dee = sim.user(g, 'u-dee', 'Dee');
    const ask4 = await sim.say(g, dee, g.help, 'where do I download it');
    assert.match(replyTo(sim, g, ask4.id)[0]?.content ?? '', /^Which one are you on: iPhone or Android\?/);
    // From production: a longer question that mentions installing isn't turned into a platform question; it goes to the team.
    sim.clock.advance(60_000);
    const eve = sim.user(g, 'u-eve', 'Eve');
    const ask5 = await sim.say(g, eve, g.help, 'do i need to install the desktop app to use it on my phone?');
    assert.equal(replyTo(sim, g, ask5.id).length, 0, 'no platform question for something download links do not answer');
    assert.ok(await sim.db.escalation.findUnique({ where: { messageId: (await stored(sim, g, ask5.id)).id } }), 'it goes to the team');

    // A member whose follow-up is still unclear isn't asked again.
    sim.fakeLlm?.overrides.delete('classify');
    sim.fakeLlm?.override('answer', (req) => {
      const [a, b] = blocks(req);
      return { ...escalate, notes: [], decision: 'clarify', answer: 'Which one are you on: iPhone or Android?', citations: [a.id, b.id], confidence: 'high' };
    });
    // A minute later, so the channel is under its answer limit.
    sim.clock.advance(60_000);
    const cy = sim.user(g, 'u-cy', 'Cy');
    const ask3 = await sim.say(g, cy, g.help, 'where can I download it?');
    const [again] = replyTo(sim, g, ask3.id);
    const unclear = await sim.say(g, cy, g.help, 'the phone one?', { replyTo: again.id });
    const [note, ...extra] = replyTo(sim, g, unclear.id);
    assert.equal(extra.length, 0);
    assert.match(note.content, /^I'm not sure about this one, so I've passed it to the team\./, 'no second clarifying question: it goes to the team');
    assert.equal((await sim.db.answer.findFirstOrThrow({ where: { messageId: (await stored(sim, g, unclear.id)).id } })).reason, 'clarify_again');
  },
};

export const s42: Scenario = {
  id: 'S42',
  title: 'A bug report with questions gets one reply: the answer, then the acknowledgement; the issue and a card carry the open question',
  async run(sim) {
    const g = await driftnote(sim);
    sim.fakeLlm?.override('answer', (req) => {
      const attach = blocks(req).find((b) => b.text.includes('4 images'));
      return /limit/i.test(questionOf(req)) && attach ? answered(attach, 'Yes, chat takes up to 4 images per message.') : escalate;
    });
    const msg = await sim.say(g, sim.user(g, 'u-jimin', 'Jimin'), g.help, "Adding a 5th image to a chat message doesn't work, nothing happens when I pick it.\nIs the 4 image limit on purpose?\nIs there a workaround for now?");
    const m = await stored(sim, g, msg.id);
    assert.equal(m.classification, 'bug');
    const replies = replyTo(sim, g, msg.id);
    assert.equal(replies.length, 1, 'one reply');
    assert.match(replies[0].content, /up to 4 images/);
    assert.match(replies[0].content, /I've also passed the bug and your other question to the team\./);
    assert.doesNotMatch(replies[0].content, /#\d|github\.com/, 'no issue number or link');
    const issue = [...sim.github.issues.values()][0];
    assert.ok(issue, 'filed');
    assert.match(issue.body, /\*\*Questions from the reporter\*\*\n- Is the 4 image limit on purpose\?\n- Is there a workaround for now\?/);
    const esc = await sim.db.escalation.findUniqueOrThrow({ where: { messageId: m.id } });
    const card = await sim.db.approvalCard.findUniqueOrThrow({ where: { id: esc.cardId! } });
    assert.match(JSON.stringify(card.view), /Still unanswered[^}]*workaround/);

    // A bug report whose question nobody can answer: the acknowledgement says the question went along too.
    sim.fakeLlm?.override('answer', () => escalate);
    const sync = await sim.say(g, sim.user(g, 'u-sam', 'Sam'), g.help, 'Sync fails with error 500 every time I open my notebook on the laptop. Is there a fix?');
    const [ack] = replyTo(sim, g, sync.id);
    assert.match(ack.content, /^Thanks for reporting this\. I've passed it and your question to the team\./);
    assert.ok(await sim.db.escalation.findUnique({ where: { messageId: (await stored(sim, g, sync.id)).id } }), 'the question reached the team');

    // The same bug from someone else, without a question: the team already tracks it, said without a number.
    // An hour later, so the thanks is written rather than a reaction (S37).
    sim.clock.advance(61 * 60_000);
    const dup = await sim.say(g, sim.user(g, 'u-tom', 'Tom'), g.help, 'Sync fails with error 500 every time I open my notebook on the laptop');
    const [tracked] = replyTo(sim, g, dup.id);
    assert.match(tracked.content, /^Thanks, the team is already tracking this\./);
    assert.doesNotMatch(tracked.content, /#\d/);
  },
};

export const s43: Scenario = {
  id: 'S43',
  title: 'When the model stays unreachable, a question still reaches the team and a chat message is left alone',
  async run(sim) {
    const g = await driftnote(sim);
    const down = () => {
      throw new LlmUnavailableError('overloaded');
    };
    sim.fakeLlm?.override('classify', down);
    sim.fakeLlm?.override('answer', down);
    const q = await sim.say(g, sim.user(g, 'u-ola', 'Ola'), g.help, `<@${sim.discord.botUserId}> does the Android app work offline?`, { mentionsBot: true });
    const m = await stored(sim, g, q.id);
    assert.equal(m.classification, 'question', 'routed as a question, not dropped as other');
    const answer = await sim.db.answer.findUniqueOrThrow({ where: { messageId: m.id } });
    assert.equal(answer.decision, 'escalated');
    assert.equal(answer.reason, 'model_error');
    const [note] = replyTo(sim, g, q.id);
    assert.match(note.content, /passed it to the team/);
    const esc = await sim.db.escalation.findUniqueOrThrow({ where: { messageId: m.id } });
    const card = await sim.db.approvalCard.findUniqueOrThrow({ where: { id: esc.cardId! } });
    assert.match(JSON.stringify(card.view), /AI model was unavailable/);

    const chat = await sim.say(g, sim.user(g, 'u-pia', 'Pia'), g.general, 'that was a fun release party yesterday');
    assert.equal((await stored(sim, g, chat.id)).classification, 'other');
    assert.equal(replyTo(sim, g, chat.id).length, 0);
  },
};

export const s44: Scenario = {
  id: 'S44',
  title: 'The reconcile sweep finishes work a crash left behind, without posting twice',
  async run(sim) {
    const g = await driftnote(sim);
    sim.fakeLlm?.override('answer', (req) => {
      const ios = blocks(req).find((b) => b.text.includes(IOS));
      return ios ? answered(ios, 'Yes, on the App Store.', { links: [{ label: 'App Store', url: IOS, evidenceId: ios.id }] }) : escalate;
    });
    const sweep = async () => {
      await sim.queue.enqueue('reliability.reconcile', {}, { jobId: `reconcile:${sim.clock.now().getTime()}` });
      await sim.drain();
    };

    // A queued job that never runs: the worker died with it.
    const lose = async (job: string, say: () => Promise<{ id: string }>) => {
      sim.queue.paused.add(job);
      const msg = await say();
      sim.queue.jobs = sim.queue.jobs.filter((j) => j.name !== job);
      sim.queue.paused.delete(job);
      return msg;
    };
    const lost = await lose('message.classify', () => sim.say(g, sim.user(g, 'u-vi', 'Vi'), g.help, 'is there an app for my iphone?'));
    assert.equal(replyTo(sim, g, lost.id).length, 0);
    sim.clock.advance(16 * 60_000);
    await sweep();
    assert.equal(replyTo(sim, g, lost.id).length, 1, 'classified, answered and posted');

    // The send job was lost after the reply was queued.
    const unsent = await lose('outbox.send', () => sim.say(g, sim.user(g, 'u-wu', 'Wu'), g.help, 'can I download it for iphone?'));
    assert.equal(replyTo(sim, g, unsent.id).length, 0);
    sim.clock.advance(16 * 60_000);
    await sweep();
    assert.equal(replyTo(sim, g, unsent.id).length, 1, 'sent');

    // A decision stored without its effects (the process died in between) is finished, once.
    const m = await stored(sim, g, unsent.id);
    await sim.db.answer.update({ where: { messageId: m.id }, data: { completedAt: null } });
    sim.clock.advance(6 * 60_000);
    await sweep();
    await sweep();
    assert.equal(replyTo(sim, g, unsent.id).length, 1, 'never posted twice');
    assert.ok((await sim.db.answer.findUniqueOrThrow({ where: { messageId: m.id } })).completedAt);
  },
};

export const s45: Scenario = {
  id: 'S45',
  title: 'Learning from the team waits for tomorrow once background work uses its share of the budget; answers keep going',
  async run(sim) {
    const g = await driftnote(sim);
    await updateSettings(sim.ctx, g.workspaceId, { dailyBudgetUsd: 1 });
    await sim.db.llmUsage.create({ data: { workspaceId: g.workspaceId, route: 'answer', model: 'claude-haiku-5-5', inputTokens: 1, outputTokens: 1, costUsd: 0.85, day: dayKey(sim.clock.now()) } });
    await sim.say(g, sim.founder, g.general, 'We now support exporting notebooks to PDF from the share menu');
    assert.equal(await sim.db.memory.count({ where: { workspaceId: g.workspaceId } }), 0, 'learning deferred, not dropped');

    sim.fakeLlm?.override('answer', (req) => {
      const ios = blocks(req).find((b) => b.text.includes(IOS));
      return ios ? answered(ios, 'Yes, on the App Store.') : escalate;
    });
    const q = await sim.say(g, sim.user(g, 'u-xi', 'Xi'), g.help, 'is driftnote on the app store for iphone?');
    assert.equal(replyTo(sim, g, q.id).length, 1, 'live answers still run under the cap');

    sim.clock.advance(24 * 3_600_000);
    await sim.drain();
    assert.ok((await sim.db.memory.count({ where: { workspaceId: g.workspaceId } })) > 0, 'learned the next day');

    // Over the whole cap nothing is classified; the reconcile sweep tries again while the message is recent.
    await sim.db.llmUsage.create({ data: { workspaceId: g.workspaceId, route: 'answer', model: 'claude-haiku-5-5', inputTokens: 1, outputTokens: 1, costUsd: 5, day: dayKey(sim.clock.now()) } });
    const late = await sim.say(g, sim.user(g, 'u-yo', 'Yo'), g.help, `<@${sim.discord.botUserId}> is driftnote on the app store?`, { mentionsBot: true });
    const m = await stored(sim, g, late.id);
    assert.equal(m.classifiedAt, null, 'over the cap nothing is classified');
  },
};

const RELEASE_NOTES = `## What's new in 3.0

Compact view was removed. The standard list is now the only list view, and its row height can be changed instead.

Search shows results as you type on Mac and Windows.`;

export const s46: Scenario = {
  id: 'S46',
  title: 'Release notes become dated knowledge, a member who says something was removed is never contradicted from docs alone, and "apk" means Android',
  async run(sim) {
    const g = await driftnote(sim);
    await addTextSource(sim.ctx, g.workspaceId, '# Driftnote views\n\n## Compact view\nCompact view shows more notes on each screen by making every row shorter. Turn it on in Settings → Appearance → Compact view. It is off on a new install.');
    await sim.drain();
    sim.clock.advance(3 * 24 * 3_600_000);
    const publishedAt = sim.clock.now();
    sim.github.release('v3.0', 'sha-v3', { notes: RELEASE_NOTES });
    sim.clock.advance(3_600_000);
    assert.deepEqual(await syncReleases(sim.ctx, g.workspaceId), { releases: 1, fresh: 1 });
    await sim.drain();

    const url = 'https://github.com/acme/hopper/releases/tag/v3.0';
    const doc = await sim.db.document.findFirstOrThrow({ where: { workspaceId: g.workspaceId, url }, include: { chunks: true } });
    assert.equal(doc.title, 'Release v3.0');
    assert.ok(doc.chunks.length >= 1 && doc.chunks.every((c) => c.firstSeenAt.getTime() === publishedAt.getTime()), 'the notes are dated by the release, not by when they were read');
    const facts = await sim.db.memory.findMany({ where: { workspaceId: g.workspaceId, sourceMessageUrl: url } });
    assert.ok(facts.some((f) => /Compact view was removed/.test(f.content)), 'what the release removed is learned as a team fact');
    assert.ok(facts.every((f) => f.sourceAt?.getTime() === publishedAt.getTime()), 'said on the day of the release');
    assert.ok(!facts.some((f) => /Search shows/.test(f.content)), 'a new feature is not learned as a change');
    // Reading the same releases again learns nothing twice.
    assert.deepEqual(await syncReleases(sim.ctx, g.workspaceId), { releases: 1, fresh: 0 });
    await sim.drain();
    assert.equal(await sim.db.memory.count({ where: { workspaceId: g.workspaceId, sourceMessageUrl: url } }), facts.length);

    // The model answers from the old docs section that it is still there: the member is told it may have changed, and the team gets the question.
    sim.fakeLlm?.override('answer', (req) => {
      const old = blocks(req).find((b) => b.id.startsWith('d:') && b.text.includes('Turn it on in Settings'));
      return old ? answered(old, 'Compact view is still there. Turn it on in Settings → Appearance → Compact view.', { change: 'denied', exists: 'yes' }) : escalate;
    });
    const gone = await sim.say(g, sim.user(g, 'u-ahm', 'Ahm'), g.help, 'where did compact view go? it is not in settings anymore since the update');
    const [told, ...rest] = replyTo(sim, g, gone.id);
    assert.match(told?.content ?? '', /^That may have changed in a recent update\. I've flagged it to the team\./);
    assert.equal(rest.length, 0);
    const goneAnswer = await sim.db.answer.findUniqueOrThrow({ where: { messageId: (await stored(sim, g, gone.id)).id } });
    assert.equal(goneAnswer.reason, 'reported_change');
    assert.equal(goneAnswer.decision, 'escalated');
    assert.ok(await sim.db.escalation.findUnique({ where: { messageId: goneAnswer.messageId } }), 'the team gets a card');

    // An answer from the release notes that confirms the change is posted.
    sim.clock.advance(31 * 60_000);
    sim.fakeLlm?.override('answer', (req) => {
      const notes = blocks(req).find((b) => b.id.startsWith('d:') && b.text.includes('Compact view was removed'));
      assert.ok(req.prompt.includes('Release notes: Release v3.0'), 'release notes are labelled as such, with their date');
      return notes ? answered(notes, 'Compact view was removed in 3.0. The standard list is the only list view now, and you can change its row height.', { change: 'confirmed', exists: 'no' }) : escalate;
    });
    const why = await sim.say(g, sim.user(g, 'u-bea', 'Bea'), g.help, 'why can I not find compact view anymore?');
    assert.match(replyTo(sim, g, why.id)[0]?.content ?? '', /^Compact view was removed in 3\.0/);

    // "apk" names the platform, so a bare "how do i get apk" isn't asked which phone they're on.
    sim.clock.advance(31 * 60_000);
    sim.fakeLlm?.override('answer', (req) => {
      const android = blocks(req).find((b) => b.text.includes(ANDROID));
      return android ? answered(android, 'The Android app is on Google Play.') : escalate;
    });
    const apk = await sim.say(g, sim.user(g, 'u-sky', 'Sky'), g.help, 'how do i get apk');
    const [store] = replyTo(sim, g, apk.id);
    assert.doesNotMatch(store?.content ?? '', /Which one are you on/);
    assert.ok(store?.content.includes(`Google Play: <${ANDROID}>`), 'the Play Store link is the answer');
  },
};
