import { describe, expect, it } from 'vitest';
import { modelFor } from '../../src/config/models';
import { gateSettles, type Card } from '../../src/core/memory';

describe('memory referee models', () => {
  it('runs the referee on Sonnet and its first look on Haiku', () => {
    expect(modelFor('memory_judge')).toBe(process.env.MODEL_MEMORY_JUDGE?.trim() || 'claude-sonnet-5-5');
    expect(modelFor('memory_gate')).toBe(process.env.MODEL_MEMORY_GATE?.trim() || 'claude-haiku-5-5');
  });
});

describe('the memory gate', () => {
  const card = { entity: 'Pro plan', attribute: 'price' } as Card;
  const other = { ref: 'm1', entity: 'Android app', attribute: 'link' } as never;
  const sameKey = { ref: 'm2', entity: 'Pro plan', attribute: 'price' } as never;
  const d = (relation: string) => ({ relation, reason: '' });

  it('settles a comparison where every item is "adds" or "unrelated"', () => {
    expect(gateSettles(new Map([['m1', d('unrelated')], ['d1', d('adds')]]), ['m1', 'd1'], card, [other])).toBe(true);
  });
  it('sends changes, missing decisions and same-key cards to the referee', () => {
    for (const r of ['same', 'replaces', 'withdraws', 'disputed']) expect(gateSettles(new Map([['m1', d(r)]]), ['m1'], card, [other]), r).toBe(false);
    expect(gateSettles(new Map([['m1', d('adds')]]), ['m1', 'd1'], card, [other])).toBe(false);
    expect(gateSettles(new Map([['m2', d('adds')]]), ['m2'], card, [sameKey])).toBe(false);
    expect(gateSettles(null, ['m1'], card, [other])).toBe(false);
  });
});
