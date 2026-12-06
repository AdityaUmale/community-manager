import { describe, expect, it } from 'vitest';
import { FakeDiscord } from '../../src/fakes/fakeDiscord';
import { FakeEmbedder } from '../../src/fakes/fakeLlm';
import { FakeTrackerBackend } from '../../src/fakes/fakeTracker';
import { cosine } from '../../src/core/vectors';
import { PlatformError } from '../../src/ports';

describe('FakeDiscord applies Discord rules', () => {
  const setup = () => {
    const d = new FakeDiscord('bot');
    d.addGuild('g');
    const ch = d.addChannel('g', 'help');
    return { d, ch };
  };
  it('dedupes on nonce', async () => {
    const { d, ch } = setup();
    const a = await d.send('g', { channelId: ch, content: 'hi', allowedUserIds: [], nonce: 'n1' });
    const b = await d.send('g', { channelId: ch, content: 'hi', allowedUserIds: [], nonce: 'n1' });
    expect(a.messageId).toBe(b.messageId);
    expect(d.sent).toHaveLength(1);
  });
  it('pings only allowed users', async () => {
    const { d, ch } = setup();
    await d.send('g', { channelId: ch, content: '<@u1> <@u2>', allowedUserIds: ['u1'], nonce: 'n' });
    expect(d.sent[0].pinged).toEqual(['u1']);
  });
  it('replies without a reference when the target was deleted', async () => {
    const { d, ch } = setup();
    const m = d.post('g', ch, 'u1', 'q');
    d.deleteMessage(m.id);
    await d.send('g', { channelId: ch, content: 'a', allowedUserIds: [], nonce: 'n', replyToMessageId: m.id });
    expect(d.sent[0].replyTo).toBeNull();
  });
  it('refuses locked threads and deleted channels', async () => {
    const { d, ch } = setup();
    const m = d.post('g', ch, 'u1', 'q');
    const t = await d.startThread('g', ch, m.id, 'x');
    expect(t).toBe(m.id);
    d.lockThread(t);
    await expect(d.send('g', { channelId: t, content: 'a', allowedUserIds: [], nonce: 'n' })).rejects.toBeInstanceOf(PlatformError);
    d.deleteChannel(ch);
    await expect(d.send('g', { channelId: ch, content: 'a', allowedUserIds: [], nonce: 'm' })).rejects.toMatchObject({ code: 'unknown_channel' });
  });
});

describe('FakeTracker', () => {
  it('models tag ancestry', async () => {
    const gh = new FakeTrackerBackend('github');
    gh.commit('a');
    gh.commit('b');
    gh.release('v1', 'a');
    gh.release('v2', 'b');
    const t = gh.tracker();
    expect(await t.tagContains('v1', 'b')).toBe(false);
    expect(await t.tagContains('v2', 'a')).toBe(true);
  });
});

describe('FakeEmbedder', () => {
  it('scores paraphrases above unrelated text', async () => {
    const e = new FakeEmbedder();
    const [a, b, c] = await e.embed(['dead letter replay only replays 100 jobs', 'replaying the dead letter queue only replays 100 jobs', 'pricing for the team plan']);
    expect(cosine(a, b)).toBeGreaterThan(0.6);
    expect(cosine(a, c)).toBeLessThan(0.2);
  });
});
