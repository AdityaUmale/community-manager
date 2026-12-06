import { describe, expect, it } from 'vitest';
import { bindGuild, guildRegistry } from '../../src/adapters/platforms';
import { FakeDiscord } from '../../src/fakes/fakeDiscord';

describe('platform registry', () => {
  it('binds each community to its own server', async () => {
    const d = new FakeDiscord('bot');
    d.addGuild('g1');
    d.addGuild('g2');
    const ch = d.addChannel('g1', 'help');
    const registry = guildRegistry({ discord: d });
    const one = registry.for({ id: 'c1', platform: 'discord', externalId: 'g1' });
    const two = registry.for({ id: 'c2', platform: 'discord', externalId: 'g2' });
    expect(await one.getChannel(ch)).toMatchObject({ id: ch, name: 'help' });
    expect(await two.getChannel(ch)).toBeNull();
    await one.send({ channelId: ch, content: 'hi', allowedUserIds: [], nonce: 'n' });
    expect(d.sent[0].guildId).toBe('g1');
    expect(one.capabilities.label).toBe('Discord');
    expect(one.botUserId).toBe('bot');
  });
  it('refuses a platform this process does not run', () => {
    const registry = guildRegistry({ discord: new FakeDiscord('bot') });
    expect(() => registry.for({ id: 'c', platform: 'telegram', externalId: '-100' })).toThrow(/No telegram client/);
  });
  it('builds message links for its own server', () => {
    const bound = bindGuild(new FakeDiscord('bot'), 'g9');
    expect(bound.messageUrl('c1', 'm1')).toBe('https://discord.com/channels/g9/c1/m1');
  });
});
