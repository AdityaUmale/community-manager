import assert from 'node:assert/strict';
import { memberActivity, searchCommunity } from '../../core/communitySearch';
import { strayNumbers } from '../../core/teamChat';
import { updateSettings } from '../../core/workspace';
import type { Scenario } from '../types';

/** The team's chat with the bot in the approvals channel (core/teamChat.ts). */

export const s60: Scenario = {
  id: 'S60',
  title: 'Team chat: questions answered from the dashboard\'s numbers, facts saved out loud, maybes asked about first, actions only after a confirm',
  async run(sim) {
    const g = await sim.guild();
    await sim.docsSource(g);
    const chat = () => sim.discord.cardMessages(g.guildId).filter((m) => !m.embeds?.length);
    const memories = () => sim.db.memory.count({ where: { workspaceId: g.workspaceId, kind: 'team_fact' } });

    // Members ask the same thing twice, and one other thing once.
    const ana = sim.user(g, 'u-ana', 'Ana');
    const raj = sim.user(g, 'u-raj', 'Raj');
    await sim.say(g, ana, g.general, 'Is there an official Ruby SDK for Rails apps?');
    await sim.say(g, raj, g.general, 'Is there an official Ruby SDK for Rails?');
    await sim.say(g, raj, g.general, 'the weather is lovely today');

    // A question about the community is answered in the channel, as a reply, with the counts the tools returned.
    const asked = await sim.say(g, sim.founder, g.approval, 'How busy was the community in the last 30 days?');
    let reply = chat().at(-1)!;
    assert.equal(reply.replyTo, asked.id, 'a reply to the question');
    assert.match(reply.content, /"messagesFromMembers":3/);
    assert.match(reply.content, /"peopleWhoWrote":2/);
    assert.match(reply.content, /no member counts/, 'says what it cannot see');
    assert.deepEqual(reply.pinged, [], 'pings nobody');
    assert.equal(await memories(), 0, 'a question is never saved as a fact');

    await sim.say(g, sim.founder, g.approval, 'What are the most asked questions this week?');
    reply = chat().at(-1)!;
    assert.match(reply.content, /"questionsAsked":2/);

    await sim.say(g, sim.founder, g.approval, 'What is waiting on me?');
    assert.match(chat().at(-1)!.content, /needs_attention/);

    // A plain fact is saved, and the bot says exactly what it saved.
    await sim.say(g, sim.founder, g.approval, 'SAML SSO is now included on the Team plan, not only Enterprise');
    reply = chat().at(-1)!;
    assert.match(reply.content, /^Saved\./);
    assert.match(reply.content, /> SAML SSO is now included on the Team plan/);
    assert.match(reply.content, /\/memories/, 'with where to edit or delete it');
    assert.equal(await memories(), 1);

    // "remember …" saves what follows.
    await sim.say(g, sim.founder, g.approval, 'remember that the Pro plan limit is 500 projects');
    const pro = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: g.workspaceId, content: { contains: '500 projects' } } });
    assert.ok(!/^remember/i.test(pro.content), 'without the word "remember"');

    // A fact that only starts with "save" keeps its first word.
    await sim.say(g, sim.founder, g.approval, 'Save files sync to the cloud every 5 minutes');
    assert.ok(await sim.db.memory.findFirst({ where: { workspaceId: g.workspaceId, content: { startsWith: 'Save files' } } }));
    await sim.db.memory.deleteMany({ where: { workspaceId: g.workspaceId, content: { startsWith: 'Save files' } } });

    // A maybe isn't saved: the bot asks first, and a no leaves nothing behind.
    await sim.say(g, sim.founder, g.approval, 'maybe we should offer free onboarding calls');
    assert.match(chat().at(-1)!.content, /Want me to save it/);
    assert.equal(await memories(), 2);
    await sim.say(g, sim.founder, g.approval, 'no');
    assert.equal(await memories(), 2);

    // A yes saves the earlier message, not the word "yes".
    await sim.say(g, sim.founder, g.approval, 'we are probably moving support hours to 9 to 5 UTC');
    await sim.say(g, sim.founder, g.approval, 'yes');
    assert.match(chat().at(-1)!.content, /support hours/);
    assert.equal(await memories(), 3);

    // A message for a teammate gets no reply and teaches nothing.
    const before = chat().length;
    await sim.say(g, sim.founder, g.approval, '<@u-cofounder> pricing now starts at 99 dollars, can you update the site');
    assert.equal(chat().length, before, 'silent');
    assert.equal(await memories(), 3);

    // Someone who isn't on the team gets nothing, even inside the channel.
    const calls = sim.fakeLlm!.calls.length;
    await sim.say(g, ana, g.approval, 'What are the most asked questions?');
    assert.equal(sim.fakeLlm!.calls.length, calls, 'no model call');
    assert.equal(chat().length, before);

    // Nothing typed here is counted as community activity or stored as a community message.
    assert.equal(await sim.db.communityMessage.count({ where: { workspaceId: g.workspaceId, channelId: g.approval } }), 0);

    // "Forget that" offers the last saved fact behind a button; nothing goes until it's pressed.
    await sim.say(g, sim.founder, g.approval, 'The Starter plan now includes 3 seats');
    const starter = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: g.workspaceId, content: { contains: 'Starter plan' } } });
    await sim.say(g, sim.founder, g.approval, 'no, forget that');
    let offer = await sim.card(g, 'chat_action');
    assert.match((offer.view as { title: string }).title, /Forget this fact/);
    assert.equal((await sim.db.memory.findUniqueOrThrow({ where: { id: starter.id } })).status, 'active', 'still there until confirmed');
    assert.match((await sim.click(g, offer, 'confirm', undefined, ana)).message, /Manage Server|manage/i, 'a member cannot confirm');
    assert.ok((await sim.click(g, offer, 'confirm')).ok);
    assert.equal((await sim.db.memory.findUniqueOrThrow({ where: { id: starter.id } })).status, 'deleted');
    assert.ok(!(await sim.click(g, offer, 'confirm')).ok, 'only once');

    // "Mark #N as shipped" is offered the same way, and Cancel changes nothing.
    await sim.say(g, ana, g.feedback, 'The export button crashes with error "E_EXPORT_500" on version 2.3.1 on macOS every time');
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    await sim.say(g, sim.founder, g.approval, `mark #${item.number} as shipped`);
    offer = await sim.card(g, 'chat_action');
    assert.ok((await sim.click(g, offer, 'cancel')).ok);
    assert.notEqual((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: item.id } })).status, 'shipped');
    await sim.say(g, sim.founder, g.approval, `mark #${item.number} as shipped`);
    assert.ok((await sim.click(g, await sim.card(g, 'chat_action'), 'confirm')).ok);
    assert.equal((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: item.id } })).status, 'shipped');
    await sim.say(g, sim.founder, g.approval, 'mark #999 as shipped');
    assert.match(chat().at(-1)!.content, /no item #999/);

    // Any one report or subject can be searched, not only the top of a ranked list.
    await sim.say(g, sim.founder, g.approval, 'How many people reported the export crash?');
    reply = chat().at(-1)!;
    assert.match(reply.content, /^search_community/);
    assert.match(reply.content, /"people":1,"messages":1,/);
    assert.match(reply.content, new RegExp(`"kind":"bug report".*"raisedBy":\\["Ana"\\],"status":"done".*"number":${item.number}`));
    await sim.say(g, sim.founder, g.approval, 'Did anyone mention "ruby sdk"?');
    reply = chat().at(-1)!;
    assert.match(reply.content, /"people":2,"messages":2,/, 'case-insensitive, counted by person');
    await sim.say(g, sim.founder, g.approval, 'Did anyone mention "eat"?');
    assert.match(chat().at(-1)!.content, /"people":0,"messages":0/, 'only messages really about it: "weather" is not "eat"');
    const [unembedded] = await sim.db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "CommunityMessage" WHERE "workspaceId" = ${g.workspaceId} AND embedding IS NULL`;
    assert.equal(Number(unembedded.n), 0, 'a search embeds the messages that had no embedding yet');

    // One member can be looked up by name or @mention; a name that fits several asks which one.
    await sim.say(g, sim.user(g, 'u-anabel', 'Anabel'), g.general, 'loving the new release');
    await sim.say(g, sim.founder, g.approval, 'what has Ana been up to?');
    reply = chat().at(-1)!;
    assert.match(reply.content, /^member_activity/);
    assert.match(reply.content, /"found":true/);
    assert.match(reply.content, /"messages":2,"questions":1,"bugReports":1/);
    assert.match(reply.content, new RegExp(`"reported":\\[\\{"number":${item.number}`));
    assert.equal((await memberActivity(sim.ctx, g.workspaceId, '<@u-ana>', 'all')).found, true, 'by @mention');
    const several = await memberActivity(sim.ctx, g.workspaceId, 'An', 'all');
    assert.equal(several.found, false);
    assert.equal(several.severalMatch?.length, 2, 'Ana and Anabel');

    // One count of people across reports and plain messages: the reporter writing about it again is still one person.
    for (const [authorId, authorName, content] of [[ana, 'Ana', 'that export crash is back after the update'], [raj, 'Raj', 'the export crash hits me as well']]) {
      await sim.db.communityMessage.create({ data: { workspaceId: g.workspaceId, communityId: g.communityId, platformMessageId: `again-${authorId}`, channelId: g.general, authorId, authorName, isTeam: false, content, postedAt: sim.clock.now() } });
    }
    const found = await searchCommunity(sim.ctx, g.workspaceId, 'all', 'export crash', []);
    assert.equal(found.people, 2, 'Ana once, and Raj');
    assert.equal(found.messages, 3);
    assert.deepEqual([found.reportsAndRequests.length, found.reportsAndRequests[0].people, found.otherMessages.messages, found.otherMessages.people], [1, 1, 2, 2]);

    // A reply to a question's card is offered as the team's answer; the member hears nothing until it's confirmed.
    await sim.say(g, raj, g.help, 'Does Hopper have a native Kotlin SDK for Android services?');
    const question = await sim.card(g, 'escalation');
    const cardMessage = sim.discord.cardMessages(g.guildId).find((m) => m.id === question.platformMessageId)!;
    const publicBefore = sim.publicIn(g, g.help).length;
    await sim.say(g, sim.founder, g.approval, 'No Kotlin SDK yet. Use the REST API from Kotlin with any HTTP client.', { replyTo: cardMessage.id });
    offer = await sim.card(g, 'chat_action');
    assert.match((offer.view as { description: string }).description, /No Kotlin SDK yet/);
    assert.equal(sim.publicIn(g, g.help).length, publicBefore, 'nothing posted yet');
    assert.ok((await sim.click(g, offer, 'confirm')).ok);
    assert.match(sim.publicIn(g, g.help).at(-1)!.content, /No Kotlin SDK yet/);
    assert.equal((await sim.db.approvalCard.findUniqueOrThrow({ where: { id: question.id } })).decision, 'answered');
    // A question about a card is answered, not posted to the member.
    await sim.say(g, raj, g.help, 'Is there a Swift SDK for watchOS background tasks?');
    const second = await sim.card(g, 'escalation');
    const offers = (await sim.cards(g, 'chat_action')).length;
    await sim.say(g, sim.founder, g.approval, 'what do we know about this?', { replyTo: second.platformMessageId! });
    assert.equal((await sim.cards(g, 'chat_action')).length, offers, 'no offer');
    assert.equal((await sim.db.approvalCard.findUniqueOrThrow({ where: { id: second.id } })).status, 'open');

    // An answer written before looking anything up is asked for once more.
    let tries = 0;
    sim.fakeLlm!.override('team_chat', () => (++tries === 1 ? { kind: 'answer', reply: 'Let me pull that for you.', item: null } : { kind: 'answer', reply: 'Nothing is waiting on you.', item: null }));
    await sim.say(g, sim.founder, g.approval, 'Anything waiting on me?');
    assert.equal(tries, 2);
    assert.equal(chat().at(-1)!.content, 'Nothing is waiting on you.');
    sim.fakeLlm!.overrides.delete('team_chat');

    // A reply with a number no tool returned isn't posted.
    sim.fakeLlm!.override('team_chat', () => ({ kind: 'answer', reply: 'You had 4,812 messages from 977 people.' }));
    await sim.say(g, sim.founder, g.approval, 'How many messages did we get?');
    reply = chat().at(-1)!;
    assert.ok(!/4,812|977/.test(reply.content));
    assert.match(reply.content, /couldn't put that together reliably/);
    sim.fakeLlm!.overrides.delete('team_chat');

    // Over the background share of the budget, the chat steps aside without a model call.
    await updateSettings(sim.ctx, g.workspaceId, { dailyBudgetUsd: 0 });
    const spent = sim.fakeLlm!.calls.length;
    await sim.say(g, sim.founder, g.approval, 'What are the most asked questions?');
    assert.match(chat().at(-1)!.content, /today's AI budget/);
    assert.equal(sim.fakeLlm!.calls.length, spent);

    // Another workspace's chat sees only its own data.
    const other = await sim.guild('Other');
    await sim.say(other, sim.founder, other.approval, 'How busy was the community in the last 30 days?');
    assert.match(sim.discord.cardMessages(other.guildId).at(-1)!.content, /"messagesFromMembers":0/);
    assert.equal((await memberActivity(sim.ctx, other.workspaceId, 'Ana', 'all')).found, false, "another workspace's members aren't found");
    assert.equal((await searchCommunity(sim.ctx, other.workspaceId, 'all', 'export crash', [])).people, 0, "nor is what they said");

    assert.deepEqual(strayNumbers('1. 12 questions in 30 days\n2. up 1,500 since 2026-11-01', ['{"count":12,"total":1500,"since":"2026-11-01"}']), []);
    assert.deepEqual(strayNumbers('About 40 people asked', ['{"people":4}']), ['40']);
  },
};

export const t10: Scenario = {
  id: 'T10',
  title: "Telegram: the founder's private chat answers questions, saves facts out loud and posts an answer after a confirm",
  async run(sim) {
    const t = await sim.telegramGroup();
    const mia = sim.tgUser(t, 501, 'Mia');
    await sim.tgSay(t.chatId, mia, 'Is there an official Ruby SDK for Rails apps?');

    const asked = await sim.tgSay(t.founderChat, sim.founderTg, 'How busy was the community in the last 30 days?');
    const reply = sim.telegram.last(t.founderChat);
    assert.equal(reply.replyTo, asked.message_id);
    assert.match(reply.text, /"messagesFromMembers":1/);
    assert.equal(reply.keyboard.length, 0);

    await sim.tgSay(t.founderChat, sim.founderTg, 'heads up: SAML SSO is now included on the Team plan, not only Enterprise');
    assert.match(sim.telegram.last(t.founderChat).text, /^Saved\./);
    assert.ok(await sim.db.memory.findFirst({ where: { workspaceId: t.workspaceId, kind: 'team_fact', content: { contains: 'SAML' } } }));

    // A reply to a question's card is offered as the answer; "Post it" sends it to the group.
    await sim.tgSay(t.chatId, mia, 'Does Hopper have a native Kotlin SDK for Android services?');
    const question = await sim.card(t, 'escalation');
    await sim.tgSay(t.founderChat, sim.founderTg, 'No Kotlin SDK yet. Use the REST API from Kotlin with any HTTP client.', { replyTo: (await sim.tgCard(t, question)).messageId });
    const offer = await sim.card(t, 'chat_action');
    const inGroup = sim.telegram.inChat(t.chatId).length;
    await sim.tgPress(sim.founderTg, await sim.tgCard(t, offer), 'Post it');
    assert.equal(sim.telegram.inChat(t.chatId).length, inGroup + 1);
    assert.match(sim.telegram.last(t.chatId).text, /No Kotlin SDK yet/);
    assert.equal((await sim.db.approvalCard.findUniqueOrThrow({ where: { id: question.id } })).decision, 'answered');

    // A group member writing to the bot privately isn't the team: no chat, no model call.
    const calls = sim.fakeLlm!.calls.length;
    await sim.tgSay(mia.id, mia, 'What are the most asked questions?');
    assert.equal(sim.fakeLlm!.calls.length, calls);
  },
};

export const sl09: Scenario = {
  id: 'SL9',
  title: 'Slack: the approvals channel answers in the thread, saves facts out loud and posts an answer after a confirm',
  async run(sim) {
    const f = await sim.slackTeam();
    const raj = sim.slackUser(f, 'Raj');
    await sim.slackSay(f, raj, f.help, 'Is there an official Ruby SDK for Rails apps?');

    const ts = await sim.slackSay(f, f.founder, f.approval, 'How busy was the community in the last 30 days? <!channel>');
    const reply = sim.slack.last(f.approval);
    assert.equal(reply.threadTs, ts, "in the question's thread");
    assert.match(reply.text, /messagesFromMembers/);
    assert.ok(!reply.broadcast && reply.pinged.length === 0, 'pings nobody');

    await sim.slackSay(f, f.founder, f.approval, 'heads up: SAML SSO is now included on the Team plan, not only Enterprise');
    assert.match(sim.slack.last(f.approval).text, /Saved\./);

    // A message in a question card's thread is offered as the answer; "Post it" sends it to the member's thread.
    const asked = await sim.slackSay(f, raj, f.help, 'Does Hopper have a native Kotlin SDK for Android services?');
    const question = await sim.card(f, 'escalation');
    await sim.slackSay(f, f.founder, f.approval, 'No Kotlin SDK yet. Use the REST API from Kotlin with any HTTP client.', { threadTs: (await sim.slackCard(question)).ts });
    const offer = await sim.card(f, 'chat_action');
    await sim.slackClick(f, f.founder, await sim.slackCard(offer), 'Post it');
    const posted = sim.slack.inChannel(f.help).at(-1)!;
    assert.equal(posted.threadTs, asked);
    assert.match(posted.text, /No Kotlin SDK yet/);
    assert.equal((await sim.db.approvalCard.findUniqueOrThrow({ where: { id: question.id } })).decision, 'answered');

    // A member added to the channel by mistake isn't the team.
    sim.slack.channel(f.teamId, f.approval).members.add(raj);
    const calls = sim.fakeLlm!.calls.length;
    await sim.slackSay(f, raj, f.approval, 'What are the most asked questions?');
    assert.equal(sim.fakeLlm!.calls.length, calls);
  },
};
