import { describe, expect, it } from 'vitest';
import { nonceFor, sanitizeContent } from '../../src/core/outbox';

describe('sanitizeContent', () => {
  it('neutralises mass and role mentions', () => {
    const out = sanitizeContent('hey @everyone and @here, ping <@&123456>', 2_000);
    expect(out).not.toMatch(/@everyone|@here/);
    expect(out).not.toMatch(/<@&\d+>/);
    expect(out).toContain('@​everyone');
  });
  it('keeps user mentions', () => {
    expect(sanitizeContent('<@42> thanks', 2_000)).toBe('<@42> thanks');
  });
  it("truncates to the platform's limit", () => {
    expect(sanitizeContent('x'.repeat(3_000), 2_000)).toHaveLength(2_000);
    expect(sanitizeContent('x'.repeat(5_000), 4_096)).toHaveLength(4_096);
  });
});

describe('nonceFor', () => {
  it('is deterministic and fits Discord’s 25-character nonce', () => {
    expect(nonceFor('shipped:a:b')).toBe(nonceFor('shipped:a:b'));
    expect(nonceFor('shipped:a:b')).not.toBe(nonceFor('shipped:a:c'));
    expect(nonceFor('k')).toHaveLength(25);
  });
});
