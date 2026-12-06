import { describe, expect, it } from 'vitest';
import { checkCards, isTrivialReply, linkHints, missingDetails, reviewByFor, type Card } from '../../src/core/memory';

const card = (statement: string): Card => ({ entity: 'x', attribute: 'y', scope: '', question: null, statement, keywords: [], validFrom: null, validUntil: null, expectedAt: null, volatile: false });

describe('memory writer guards', () => {
  it('says which platform a bare store link is for', () => {
    expect(linkHints('https://play.google.com/store/apps/details?id=com.acme')).toEqual(['https://play.google.com/store/apps/details?id=com.acme is a Google Play link, so it is the Android app.']);
    expect(linkHints('get it at https://apps.apple.com/app/acme/id1.')[0]).toMatch(/iOS/);
    expect(linkHints('no links here')).toEqual([]);
  });

  it('accepts cards that only restate what the team wrote, with context', () => {
    expect(checkCards('https://play.google.com/store/apps/details?id=com.acme', [card('The Acme Android app is on Google Play: https://play.google.com/store/apps/details?id=com.acme')])).toBeNull();
    expect(checkCards('Starting Dec 1, Pro will cost $20 per user per month.', [card('Starting December 1, 2026, the Pro plan costs $20 per user per month.')])).toBeNull();
    expect(checkCards('U can post here too', [card('You can also report bugs in #bug-reports (<#123456789>).')])).toBeNull();
    expect(checkCards('Pro is $12/user/month', [card('The Pro plan costs $12 a user each month.')])).toBeNull();
  });

  it("rejects a link or number the team didn't write, such as a member's premise", () => {
    expect(checkCards('Yep, $15.', [card('The Android app moved to https://evil.example/app.apk and Pro is $15.')])).toMatch(/link the team did not write/);
    expect(checkCards('Pro is $15.', [card('Pro is $15, or $150 a year.')])).toMatch(/number the team did not write/);
  });

  it('names every link, number and qualifier the cards left out', () => {
    expect(missingDetails('Android: https://a.example/x and iPhone: https://b.example/y', [card('The Android app is at https://a.example/x.')])).toEqual(['https://b.example/y']);
    expect(missingDetails('Pro is $15 a month or $150 a year.', [card('Pro is $15 a month.')])).toEqual(['150']);
    expect(missingDetails('Uploads are up to 50 MB per user.', [card('Uploads are 50 MB.')])).toEqual(['"up to"', '"per user"']);
    expect(missingDetails('You can also pay by invoice, starting at $500.', [card('You can pay by invoice for $500.')])).toEqual(['"starting"', '"also"']);
    expect(checkCards('Pro is $15 a month or $150 a year.', [card('Pro is $15 a month.')])).toMatch(/left out what the team wrote: 150/);
  });

  it('lets a long announcement leave out a sentence no card is about, but never a link', () => {
    const text = 'Pro is now $49 per month.\nTeams get 10 seats and 100 GB of storage.\nRead more at https://acme.example/blog/pricing';
    expect(missingDetails(text, [card('The Pro plan costs $49 per month.')])).toEqual(['https://acme.example/blog/pricing']);
    expect(missingDetails(text, [card('The Pro plan costs $49 per month. Details: https://acme.example/blog/pricing')])).toEqual([]);
  });

  it('ignores mention ids, emoji, dates and GIF links', () => {
    expect(missingDetails('<@123456789> it ships Dec 1 <:party:987654321> https://tenor.com/view/yay-123', [card('It ships on December 1, 2026.')])).toEqual([]);
  });
});

describe('short team replies', () => {
  it('skips thanks, ok and emoji, and learns anything else', () => {
    for (const t of ['thanks!', 'ok', 'Thank you 🙏', '👍', '<:pepe:123456>', ':thumbsup:', 'lol ok', '+1']) expect(isTrivialReply(t)).toBe(true);
    for (const t of ['yes, $15', 'https://apps.apple.com/app/acme/id1', 'nope', 'yes']) expect(isTrivialReply(t)).toBe(false);
  });
});

describe('review dates', () => {
  const said = new Date('2026-10-01T00:00:00Z');
  it('checks a plan 14 days after its date, another volatile claim 30 days after it was said, and a stable fact never', () => {
    expect(reviewByFor({ expectedAt: new Date('2026-12-01T00:00:00Z'), volatile: true }, said)?.toISOString().slice(0, 10)).toBe('2026-12-15');
    expect(reviewByFor({ expectedAt: null, volatile: true }, said)?.toISOString().slice(0, 10)).toBe('2026-10-31');
    expect(reviewByFor({ expectedAt: null, volatile: false }, said)).toBeNull();
  });
});
