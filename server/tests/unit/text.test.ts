import { describe, expect, it } from 'vitest';
import { chunkDocument, estimateTokens } from '../../src/adapters/ingest/chunker';
import { extractHtml, extractMarkdown } from '../../src/adapters/ingest/extract';
import { prefilter } from '../../src/core/intake';
import { keptAttachments, messageText, pdfPages } from '../../src/core/attachments';
import { fuseReciprocalRanks, orTsQuery } from '../../src/core/retrieval';
import { find, findArray, issueDestinations } from '../../src/adapters/trackers/composio';
import { renderComponents } from '../../src/adapters/discord/rest';
import { inviteUrl } from '../../src/api/app';
import { neutralizeForTracker, stripLinks } from '../../src/core/cards';
import { feedbackAck, feedbackAckLine, isMeToo, isPushback } from '../../src/core/feedback';
import { isAcknowledgement } from '../../src/core/answer';

describe('prefilter', () => {
  it('drops trivial messages without the LLM', () => {
    expect(prefilter('gm', false)?.type).toBe('other');
    expect(prefilter('thanks!!', false)?.type).toBe('other');
    expect(prefilter('👍', false)?.type).toBe('other');
  });
  it('lets questions, mentions and real messages through', () => {
    expect(prefilter('how?', false)).toBeNull();
    expect(prefilter('hi', true)).toBeNull();
    expect(prefilter('the dashboard crashes on login', false)).toBeNull();
  });
  it('lets short messages that say something through', () => {
    expect(prefilter('ios app', false)).toBeNull();
    expect(prefilter('android', false)).toBeNull();
    expect(prefilter('lol ok', false)?.type).toBe('other');
  });
  it('drops acknowledgement phrases too, but not reports or follow-ups', () => {
    for (const t of ['thank you so much!', 'got it, makes sense', 'thanks for the help 🙏', 'sounds good']) expect(prefilter(t, false)?.type, t).toBe('other');
    for (const t of ['same error here', 'still broken', 'thanks, but the export fails', 'thank you, what about android?']) expect(prefilter(t, false), t).toBeNull();
  });
  it('tells a "me too" among the dropped messages', () => {
    for (const t of ['same', 'Same here!!', '+1', 'this', 'here too', 'lol same', 'yes this 👆', '+1 :pray:', 'me too', 'same here, thanks']) {
      expect(prefilter(t, false)?.type, t).toBe('other');
      expect(isMeToo(t), t).toBe(true);
    }
    // A reply to the bot is stored as addressed to it; a "same" there is still a "me too", not something to answer.
    expect(prefilter('same', true)?.type).toBe('other');
    for (const t of ['thanks', 'ok', 'gm', 'yes', '👍', 'no', 'same error here', 'this is broken', 'same?', '<@123> same']) expect(isMeToo(t), t).toBe(false);
  });
});

describe('attachments', () => {
  const file = (name: string, contentType: string | null, url = `https://cdn.discordapp.com/attachments/1/2/${name}`, size = 1_000) => ({ url, name, contentType, size });

  it('keeps up to three screenshots, PDFs and text files from the Discord CDN to read, then up to three others to note', () => {
    const kept = keptAttachments([
      file('a.png', 'image/png'),
      file('b.zip', 'application/zip'),
      file('c.pdf', 'application/pdf'),
      file('d.log', null),
      file('g.json', 'application/json'),
      file('e.png', 'image/png', 'https://evil.example/e.png'),
      file('f.jpg', 'image/jpeg', 'https://media.discordapp.net/attachments/1/2/f.jpg', 6_000_000),
      file('h.svg', 'image/svg+xml'),
    ]);
    // Three to read; then the zip, g.json (readable, but a fourth) and the image from elsewhere, noted by name.
    expect(kept.map((a) => a.name)).toEqual(['a.png', 'c.pdf', 'd.log', 'b.zip', 'g.json', 'e.png']);
    expect(kept.map((a) => 'read' in a)).toEqual([false, false, false, true, true, true]);
  });

  it('tells an acknowledgement from a reply that says something', () => {
    for (const t of ['thanks!', 'I know that', 'ok cool 👍', 'got it, thanks', 'makes sense', '🙏', 'thank you so much!', 'thanks :)', '<@123> thanks', '@hopperbot thx', 'kkkk', 'hahaha ok', 'thanks for the help']) expect(isAcknowledgement(t), t).toBe(true);
    for (const t of ["that's wrong", 'still broken', 'Windows 11', 'explain the second step', 'no', 'yes', 'sure', 'same error here', 'thanks, but how do I export?']) expect(isAcknowledgement(t), t).toBe(false);
  });

  it('is fast on any input', () => {
    const started = performance.now();
    for (const t of [`${'k'.repeat(10_000)} valeu`, `${'thanks '.repeat(5_000)}?`, `${'ha'.repeat(10_000)}!`, `${'ok '.repeat(5_000)}x`]) isAcknowledgement(t);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("counts a PDF's pages from its page tree", () => {
    const pdf = (s: string) => new TextEncoder().encode(s);
    expect(pdfPages(pdf('<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >> << /Type /Page >> << /Type /Page >>'))).toBe(2);
    expect(pdfPages(pdf('<< /Type /Pages /Count 120 >>'))).toBe(120);
    expect(pdfPages(pdf('%PDF-1.7 compressed object streams only'))).toBe(0);
  });

  it('appends what the attachments show to the message', () => {
    expect(messageText({ content: 'hi', attachmentText: null })).toBe('hi');
    expect(messageText({ content: '', attachmentText: '[Attached image "x.png"]\nError 500' })).toBe('[Attached image "x.png"]\nError 500');
    expect(messageText({ content: 'look', attachmentText: '' })).toBe('look');
  });
});

describe('chunker', () => {
  it('splits on headings and keeps the heading as context', () => {
    const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
    const chunks = chunkDocument('Retries', `## Defaults\n${words(80)}\n## Configuring\n${words(80)}`);
    expect(chunks).toHaveLength(2);
    expect(chunks[0].heading).toBe('Defaults');
    expect(chunks[0].text.startsWith('Retries › Defaults')).toBe(true);
  });
  it('splits long sections with overlap', () => {
    const body = Array.from({ length: 1_000 }, (_, i) => `w${i}`).join(' ');
    const chunks = chunkDocument('Long', body);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((c) => c.text.split(/\s+/).length <= 460)).toBe(true);
  });
  it('merges a tiny section into the next', () => {
    const chunks = chunkDocument('T', `## Tiny\nshort text\n## Big\n${'x '.repeat(100)}`);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toContain('Tiny: short text');
  });
  it('keeps the heading of every merged section', () => {
    const page = extractHtml(
      '<main><h1>Plans</h1><h2>Free</h2><p>Up to 3 boards. No API access.</p><h2>Pro — $12 per user per month</h2><p>Unlimited boards and full API access.</p><h2>Changing plans</h2><p>Upgrade or downgrade any time under Settings, Billing.</p></main>',
      'https://docs.example/pricing',
    );
    const merged = chunkDocument('Plans', page.text)[0].text;
    expect(merged.startsWith('Plans\nFree: Up to 3 boards. No API access.')).toBe(true);
    expect(merged).toContain('Pro — $12 per user per month: Unlimited boards and full API access.');
  });
  it('estimates tokens like Graspnote', () => {
    expect(estimateTokens('abcd'.repeat(10))).toBe(10);
  });
});

describe('extract', () => {
  it('keeps headings and drops nav and footer', () => {
    const page = extractHtml('<html><head><title>T</title></head><body><nav>menu</nav><main><h1>Retries</h1><p>Hopper retries failed jobs three times by default, with exponential backoff between the attempts.</p><h2>Configuring</h2><p>Set retries on the job definition to change how many times a failed job runs again.</p></main><footer>©</footer></body></html>', 'https://docs.example.com/retries');
    expect(page.text).toContain('## Configuring');
    expect(page.text).not.toContain('menu');
  });
  it('keeps link targets, so a store button keeps its URL', () => {
    const page = extractHtml(
      '<html><body><main><h1>Download</h1><p>Get Driftnote for iPhone on the <a href="https://apps.apple.com/app/driftnote/id6450012345">App Store</a> and sign in with the account you already use on your computer.</p><div><a class="btn" href="/download/mac">Download for Mac</a></div><p><a href="#top">Back to top</a> or write to <a href="mailto:hi@driftnote.app">us</a>.</p></main></body></html>',
      'https://driftnote.app/docs/install',
    );
    expect(page.text).toContain('[App Store](https://apps.apple.com/app/driftnote/id6450012345)');
    expect(page.text).toContain('[Download for Mac](https://driftnote.app/download/mac)');
    expect(page.text).not.toContain('#top');
    expect(page.text).not.toContain('mailto:');
  });
  it('strips front matter from markdown', () => {
    const page = extractMarkdown('---\ntitle: x\n---\n# Changelog\n## v1\nfixed', 'CHANGELOG.md');
    expect(page.title).toBe('Changelog');
    expect(page.text).toContain('## v1');
  });
});

describe('retrieval helpers', () => {
  it('fuses ranks across lists', () => {
    const fused = fuseReciprocalRanks([{ id: 'a', ranks: [1, 1] }, { id: 'b', ranks: [2, null] }, { id: 'c', ranks: [null, null] }]);
    expect(fused.map((f) => f.id)).toEqual(['a', 'b']);
  });
  it('builds an OR query of key terms', () => {
    expect(orTsQuery('How do I configure the retries for a job?')).toBe('configure | retries | job');
    expect(orTsQuery('?')).toBe('zzqqnomatch');
  });
  it('widens a platform or install question with the words docs use', () => {
    const q = orTsQuery('how do I get it on my iphone');
    expect(q.split(' | ')).toEqual(expect.arrayContaining(['iphone', 'ios', 'appstore', 'download', 'install']));
    expect(orTsQuery('is there an android version').split(' | ')).toEqual(expect.arrayContaining(['android', 'google', 'play']));
  });
});

describe('feedback acknowledgements', () => {
  it('never names an issue', () => {
    expect(feedbackAck('bug', false)).toBe("Thanks for reporting this. I've passed it to the team.");
    expect(feedbackAck('request', false, 2)).toBe("Thanks for the idea! I've passed it and your questions to the team.");
    expect(feedbackAck('bug', true, 1)).toBe("Thanks, the team is already tracking this. I've passed your question on too.");
    expect(feedbackAckLine('bug', 1)).toBe("I've also passed the bug and your other question to the team.");
    expect(feedbackAckLine('request')).toBe("I've also passed the idea to the team.");
  });
  it('tells a member pushing the bot away from other talk', () => {
    for (const text of ["I didn't ask you to pass it to the team 🤦", 'nobody asked lol', "I'm not talking to you, bot", 'can you stop replying to everything', 'I did not ask for that']) expect(isPushback(text, false), text).toBe(true);
    // "Shut up" or "go away" counts only when said to the bot.
    expect(isPushback('shut up', true)).toBe(true);
    expect(isPushback('shut up, no way that worked', false)).toBe(false);
    for (const text of ['I asked you yesterday about the export bug', 'did anyone ask the team about this?', "the bot didn't answer my question", 'please stop the sync from running twice']) expect(isPushback(text, false), text).toBe(false);
  });
});

describe('composio response helpers', () => {
  it('finds nested objects and arrays regardless of envelope', () => {
    const data = { data: { response_data: { issue: { number: 4, html_url: 'u' } } } };
    expect(find<{ number: number }>(data, (v) => typeof v.number === 'number')?.number).toBe(4);
    expect(findArray(data, (v) => typeof v.tag_name === 'string')).toEqual([]);
    expect(findArray({ x: [{ tag_name: 'v1' }] }, (v) => typeof v.tag_name === 'string')).toHaveLength(1);
  });
  it('offers the main repo behind a fork, and only repos with issues on', () => {
    const repos = [
      { full_name: 'me/app', fork: true, has_issues: false },
      { full_name: 'me/site', has_issues: true },
      { full_name: 'me/old', has_issues: true, archived: true },
      { full_name: 'org/lib', has_issues: true },
    ];
    const parents = [{ full_name: 'owner/app', has_issues: true }, { full_name: 'org/lib', has_issues: true }];
    expect(issueDestinations(repos, parents).map((d) => d.id)).toEqual(['owner/app', 'org/lib', 'me/site']);
  });
});

describe('discord rendering', () => {
  it('puts at most 5 buttons per row', () => {
    const buttons = Array.from({ length: 7 }, (_, i) => ({ customId: `c:${i}`, label: `b${i}`, style: 'primary' as const }));
    const rows = renderComponents(buttons);
    expect(rows).toHaveLength(2);
    expect(rows[0].components).toHaveLength(5);
  });
  it('builds an invite URL with bot and command scopes', () => {
    const url = new URL(inviteUrl('123', '456'));
    expect(url.searchParams.get('scope')).toBe('bot applications.commands');
    expect(url.searchParams.get('guild_id')).toBe('456');
  });
});

describe('posted text safety', () => {
  it('strips links the model or the question added, keeping masked-link labels', () => {
    expect(stripLinks('Reset it [here](https://evil.example/login) or at https://evil.example/x now.')).toBe('Reset it here or at now.');
    expect(stripLinks('See <https://evil.example> @everyone')).toBe('See');
  });
  it('keeps an allowed link that ends a sentence', () => {
    const allow = (url: string) => url === 'https://status.acme.dev';
    expect(stripLinks('The status page is at https://status.acme.dev.', allow)).toBe('The status page is at https://status.acme.dev.');
    expect(stripLinks('Try https://evil.example.', allow)).toBe('Try .');
  });
  it('keeps only the exact URLs the cited evidence contains, not other paths on the same host', () => {
    const allow = (url: string) => url === 'https://api.pixelboard.dev/v1/boards';
    const text = 'Run `curl https://api.pixelboard.dev/v1/boards` (not https://api.pixelboard.dev/v1/admin or https://evil.example).';
    expect(stripLinks(text, allow)).toBe('Run `curl https://api.pixelboard.dev/v1/boards` (not or ).');
  });
  it('keeps an allowed masked link with its URL', () => {
    const allow = (url: string) => url === 'https://apps.apple.com/app/x/id1';
    expect(stripLinks('Get [the iOS app](https://apps.apple.com/app/x/id1) or [this](https://evil.example).', allow)).toBe('Get the iOS app (<https://apps.apple.com/app/x/id1>) or this.');
  });
  it('neutralizes mentions, issue refs and images for trackers', () => {
    const out = neutralizeForTracker('@torvalds @org/security see #12 ![](https://t.example/p.gif)');
    expect(out).not.toMatch(/@[\w]/);
    expect(out).not.toMatch(/#\d/);
    expect(out).not.toContain('t.example');
  });
});
