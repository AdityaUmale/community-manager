import assert from 'node:assert/strict';
import type { Scenario } from '../types';

export const smoke: Scenario = {
  id: 'S0',
  title: 'Smoke: message in → stored → classified',
  async run(sim) {
    const g = await sim.guild();
    const u = sim.user(g, 'u-nina', 'nina');
    const msg = await sim.say(g, u, g.general, 'the dashboard crashes with a 500 error when I open the dead letter page');
    const stored = await sim.db.communityMessage.findFirstOrThrow({ where: { platformMessageId: msg.id } });
    assert.equal(stored.classification, 'bug');
    assert.ok(stored.classifiedAt);
  },
};
