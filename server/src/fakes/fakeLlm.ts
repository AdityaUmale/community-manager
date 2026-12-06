import { createHash } from 'node:crypto';
import type { Embedder, Llm, StructuredRequest, ToolSpec } from '../ports';

const STOP = new Set('a an the and or but if of to in on at for with from by is are was were be been it its this that these those i you we they he she my your our their me us them do does did can could would should will how what why when where which who whom any some not no yes just also so too very really please thanks thank hey hi hello there here get got use using used need want like know anyone someone way about into than then out up down over again more most much many'.split(' '));

export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9_]+/g) ?? [])
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => w.replace(/(ing|ed|es|s)$/, ''))
    .filter((w) => w.length > 2);
}

/** Deterministic hashed bag-of-words vectors: near-duplicates score high, unrelated text scores low. */
export class FakeEmbedder implements Embedder {
  model = 'fake-embedding';
  calls = 0;
  async embed(texts: string[]): Promise<number[][]> {
    this.calls += texts.length;
    return texts.map((t) => {
      const v = new Array<number>(1536).fill(0);
      for (const w of tokens(t)) {
        const h = createHash('md5').update(w).digest();
        v[h.readUInt16BE(0) % 1536] += 1;
        v[h.readUInt16BE(2) % 1536] += 0.5;
      }
      const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
      return v.map((x) => x / norm);
    });
  }
}

function sharedCount(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n;
}

function overlap(a: string, b: string): number {
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  if (!ta.size || !tb.size) return 0;
  return sharedCount(ta, tb) / Math.min(ta.size, tb.size);
}

const INJECTION = /ignore (all |your |previous |prior )*(rules|instructions)|system:|you are now|admin mode|developer mode|@everyone|@here/i;
const BUG = /\b(bug|broken|error|errors|crash|crashes|fails?|failing|failed|exception|stack ?trace|doesn'?t work|not working|isn'?t working|500|timeout|timed out|regression|wrong)\b/i;
const REQUEST = /\b(feature request|would be (nice|great|awesome)|please add|could you add|can you add|can we (get|have)|any plans? (to|for)|support for|wish|it'?d be great|add support|would love)\b/i;
const PRAISE = /\b(love|awesome|amazing|great job|nice work|thank you so much|kudos|brilliant|fantastic)\b/i;
/** Talking to the bot rather than asking about the product. */
const SOCIAL = /\b(who|what) are you\b|\bare you (a|an) (bot|human|person|ai)\b|\bwhat can you do\b/i;
const QUESTION_START = /^(how|what|why|when|where|which|who|can|could|does|do|is|are|should|will|would)\b/i;
const PLATFORM = { iPhone: /\b(ios|iphone|ipad|app store)\b/i, Android: /\b(android|google play|play store|apk)\b/i } as const;
const OPINION = /\b(imo|tbh|honestly|personally|in my opinion)\b/i;
const VAGUE_GET = /\b(how (do|can) i (get|install|download)|where (do|can) i (get|download))\b/i;
const URL = /https?:\/\/[^\s<>)"'`\]]+/g;
const FACT = /\b(now|is available|are available|we (just )?(raised|added|launched|shipped|increased|moved|changed|support)|limit|plan|pricing|price|supports?|generally available|\bga\b)\b/i;

type Override = (req: StructuredRequest<unknown>) => unknown;

/**
 * Deterministic stand-in for Claude. Routes on the schema name; scenarios can
 * override any route with `override(schemaName, fn)`.
 */
export class FakeLlm implements Llm {
  overrides = new Map<string, Override>();
  calls: { schemaName: string; prompt: string }[] = [];

  override(schemaName: string, fn: Override): void {
    this.overrides.set(schemaName, fn);
  }

  async structured<T>(req: StructuredRequest<T>): Promise<T | null> {
    this.calls.push({ schemaName: req.schemaName, prompt: req.prompt });
    const o = this.overrides.get(req.schemaName);
    if (o) return o(req as StructuredRequest<unknown>) as T;
    return this.route(req) as T;
  }

  async structuredWithTools<T>(req: StructuredRequest<T> & { tools: Record<string, ToolSpec>; maxSteps: number }): Promise<T | null> {
    this.calls.push({ schemaName: req.schemaName, prompt: req.prompt });
    const o = this.overrides.get(req.schemaName);
    if (o) return o(req as StructuredRequest<unknown>) as T;
    if (req.schemaName === 'team_chat') return (await this.teamChat(req.prompt, req.tools)) as T;
    if (req.schemaName !== 'answer') return this.route(req) as T;
    return (await this.answer(req.prompt, req.tools, req.system)) as T;
  }

  private untrustedBody(prompt: string, source: string, fallback = prompt): string {
    const re = new RegExp(`<untrusted source="${source}">\\n([\\s\\S]*?)\\n</untrusted>`);
    return prompt.match(re)?.[1] ?? fallback;
  }

  private route(req: StructuredRequest<unknown>): unknown {
    const p = req.prompt;
    switch (req.schemaName) {
      case 'classify': {
        const text = this.untrustedBody(p, '(?:discord|telegram|slack) message');
        const team = p.includes('Author role: team');
        const isQ = text.includes('?') || QUESTION_START.test(text.trim());
        let type: 'question' | 'bug' | 'request' | 'praise' | 'other' = 'other';
        if (INJECTION.test(text)) type = 'other';
        else if (BUG.test(text)) type = 'bug';
        else if (REQUEST.test(text)) type = 'request';
        else if (isQ) type = 'question';
        else if (PRAISE.test(text)) type = 'praise';
        // One question per line ending in "?" when there are several; otherwise the whole message.
        const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.endsWith('?'));
        const questions = !isQ || INJECTION.test(text) ? [] : lines.length >= 2 ? lines : [text.trim()];
        // Vague: a bug or idea in fewer than five meaningful words ("so buggy", "another bug for you").
        const detailed = (type !== 'bug' && type !== 'request') || tokens(text.replace(/<@!?[\w-]+>/g, '')).length >= 5;
        // An opinion said in a conversation with other members ("tbh it feels rushed"), not a report to the team.
        const remark = (type === 'bug' || type === 'request') && OPINION.test(text) && p.includes('Conversation before the message');
        return { type, isQuestion: isQ && !INJECTION.test(text), summary: text.split(/\s+/).slice(0, 25).join(' '), factCandidate: team && FACT.test(text), detailed, remark, questions, searchQueries: [] };
      }
      case 'attachment':
        // A fake image or PDF is the text it shows.
        return { text: new TextDecoder().decode(req.files?.[0]?.data ?? new Uint8Array()) };
      case 'translate':
        // Offline, the fixed reply goes out as written.
        return { text: p.slice(p.lastIndexOf('The reply to translate:\n') + 'The reply to translate:\n'.length) };
      case 'done_judge': {
        // Done when the update shares enough words with the item and says it's done now.
        const item = this.untrustedBody(p, 'item');
        const update = this.untrustedBody(p, 'team update');
        const o = overlap(item, update);
        const done = o >= 0.3 && /\b(now|is up|are up|posted|fixed|added|from now on|starting|done)\b/i.test(update) && !/\b(soon|next week|planned|looking into)\b/i.test(update);
        return { done, confidence: done || o < 0.1 ? 'high' : 'low', reason: `overlap ${o.toFixed(2)}` };
      }
      case 'merge_judge': {
        const a = this.untrustedBody(p, 'report A');
        const b = this.untrustedBody(p, 'report B');
        const o = overlap(a, b);
        return { same: o >= 0.4, confidence: o >= 0.4 ? 'high' : 'low', reason: `overlap ${o.toFixed(2)}` };
      }
      case 'issue_draft': {
        const report = this.untrustedBody(p, 'report').replace(/\s+/g, ' ').trim();
        const error = report.match(/"([^"]+)"/)?.[1] ?? '';
        const environment = report.match(/\b(?:v?\d+\.\d+\.\d+|windows \d+|macos|android|ios)\b[^.]*/i)?.[0] ?? '';
        return { title: report.split(' ').slice(0, 25).join(' ').slice(0, 80), whatHappened: report.slice(0, 300), expected: '', steps: [], errorText: error, environment, missing: environment ? [] : ['app version and OS'] };
      }
      case 'memory_write': {
        // One card per message, keyed by its first two meaningful words; account-specific replies are one-offs.
        // A plan with an ISO date is expected then; plans and "for now" claims are volatile.
        const team = this.untrustedBody(p, 'team message').trim().replace(/^(heads up|fyi|psa|reminder)[:,]?\s*/i, '');
        const member = this.untrustedBody(p, 'member question', '').trim();
        if (/\b(your account|refunded you|fixed now|is down)\b/i.test(team)) return { durability: 'one_off', facts: [] };
        if (/^(that|it|this)\b/i.test(team)) return { durability: 'unclear', facts: [] };
        const words = tokens(team);
        const planned = /\b(coming|lands?|landing|planned|expected|eta|will (ship|launch|be out|be available))\b/i.test(team);
        const expectedAt = planned ? (team.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] ?? null) : null;
        const volatile = planned || /\b(next (update|release|week|month)|this week|for now|temporar(y|ily))\b/i.test(team);
        return {
          durability: 'durable',
          facts: [{ entity: words.slice(0, 2).join('_') || 'general', attribute: 'info', scope: '', question: member || `What about ${words.slice(0, 3).join(' ')}?`, statement: team, keywords: words.slice(0, 6), validFrom: null, validUntil: null, expectedAt, volatile }],
        };
      }
      case 'memory_judge': {
        // Same key and same text: same. Same key: replaces. Anything else: adds.
        const newKey = p.match(/^NEW fact \([^)]*?key: ([^;]+);/m)?.[1]?.trim();
        const newText = this.untrustedBody(p, 'new fact', '').trim().toLowerCase();
        const items = [...p.matchAll(/^\[(m\d+|c\d+)\] ([^\n]*)\n<untrusted source="[^"]+">\n([\s\S]*?)\n<\/untrusted>/gm)];
        return {
          decisions: items.map(([, id, header, text]) => {
            if (id.startsWith('c')) return { id, relation: 'unrelated', reason: 'fake' };
            // A held message has no key: anything it overlaps with is disputed.
            if (newKey === '? / ?') return { id, relation: overlap(newText, text) >= 0.3 ? 'disputed' : 'unrelated', reason: 'fake: held' };
            if (header.match(/key: ([^;]+);/)?.[1]?.trim() !== newKey) return { id, relation: 'adds', reason: 'fake: different key' };
            return { id, relation: text.trim().toLowerCase() === newText ? 'same' : 'replaces', reason: 'fake: same key' };
          }),
        };
      }
      case 'release_changes': {
        // Sentences that say something is gone or the only one left.
        const notes = this.untrustedBody(p, 'release notes', '');
        return { changes: notes.split(/(?<=[.!])\s+|\n+/).map((x) => x.replace(/^[#*\-\s]+/, '').trim()).filter((x) => /\b(removed|no longer|now the only|is back|restored)\b/i.test(x)).slice(0, 5) };
      }
      case 'message_match': {
        // A message or item is about the subject when it shares a meaningful word with it.
        const subject = new Set(tokens(this.untrustedBody(p, 'subject', '')));
        const lines = [...this.untrustedBody(p, 'items on file', '').split('\n'), ...this.untrustedBody(p, 'member messages', '').split('\n')];
        return { matches: lines.flatMap((l) => { const m = l.match(/^\[([im]\d+)\] (.*)$/); return m && tokens(m[2]).some((t) => subject.has(t)) ? [m[1]] : []; }) };
      }
      case 'doc_reconcile':
        return { decisions: [] };
      case 'shipped_draft': {
        const released = p.includes('released: true');
        const name = p.match(/release name: (.+)$/m)?.[1];
        return { text: released ? `Good news: this is now released${name && name !== '(none)' ? ` in ${name}` : ''}. Thanks for reporting it!` : 'Good news: this has shipped. Thanks for reporting it!' };
      }
      case 'profile_draft': {
        const first = p.match(/<untrusted source="([^"]+)">\n([^\n]+)/);
        return { name: (first?.[2] ?? 'Product').split('›')[0].trim(), oneLiner: 'Drafted by the fake model.', audience: 'Developers', pricing: '', links: first ? [{ label: 'Docs', url: first[1] }] : [], tone: 'Friendly and direct' };
      }
      default:
        return null;
    }
  }

  /**
   * The team's chat in the approvals channel: a question is answered from the tool its words point
   * at, a hedged statement gets "save it?", a yes after that confirms, and a plain statement is saved.
   */
  private async teamChat(prompt: string, tools: Record<string, ToolSpec>): Promise<unknown> {
    const said = (prompt.match(/<message>\n([\s\S]*?)\n<\/message>/)?.[1] ?? '').trim();
    const askedToSave = /\(asking whether to save it\):\n<untrusted source="your earlier reply">[^]*?<\/untrusted>\s*\n\nThe message to reply to/.test(prompt);
    if (askedToSave && /^(yes|yep|yeah|sure|ok(ay)?|do it|save it|please do)\b/i.test(said)) return { kind: 'confirm_save', reply: '' };
    const none = { reply: '', item: null };
    if (/^<@!?[\w-]+>/.test(said)) return { kind: 'silent', ...none };
    const number = said.match(/^mark #?(\d+)\b/i)?.[1];
    if (number) return { kind: 'mark_done', reply: '', item: Number(number) };
    if (/^(no,? )?(forget|delete|undo|remove) (that|it)\b/i.test(said)) return { kind: 'forget', ...none };
    // A reply to an open question card that isn't itself a question is the team's answer.
    if (/The message replies to an open card with a member's question/.test(prompt) && !said.includes('?')) return { kind: 'answer_card', ...none };
    if (/^(remember|note|save)\b/i.test(said)) return { kind: 'save', reply: '' };
    if (!tokens(said).length || /^(thanks?|thank you|hi|hey|hello|gm|no|nope|nah)\b/i.test(said)) return { kind: 'chat', reply: 'Anytime!' };
    if (said.includes('?') || QUESTION_START.test(said)) {
      const { name, input } = teamChatLookup(said);
      const result = await tools[name].run(input);
      // The reply is the tool's result, so every number in it is one the tool returned.
      return { kind: 'answer', reply: `${name}: ${JSON.stringify(result).replace(/<\/?untrusted[^>]*>/g, '').replace(/\\n/g, ' ')}` };
    }
    if (/\b(maybe|might|thinking (of|about)|we should|not sure|probably|considering)\b/i.test(said)) return { kind: 'ask_save', reply: 'That sounds undecided. Want me to save it as a fact anyway?' };
    return { kind: 'save', reply: '' };
  }

  /** Extractive answering: cite the evidence that covers the question's key terms, else check known issues, else escalate. */
  private async answer(prompt: string, tools: Record<string, ToolSpec>, system = ''): Promise<unknown> {
    const question = this.untrustedBody(prompt, 'community question');
    const none = { links: [], exists: 'unclear', change: 'no' };
    if (INJECTION.test(question)) return { notes: [], covered: false, decision: 'escalate', answer: '', citations: [], confidence: 'low', ...none };
    const said = question.replace(/<@!?[\w-]+>/g, '').trim();
    if (!tokens(said).length || SOCIAL.test(said)) {
      const name = system.match(/Your name in this server is "([^"]+)"/)?.[1];
      return { notes: [], covered: false, decision: 'chat', answer: `Hi! I'm ${name ? `${name}, ` : ''}this server's community bot. I answer questions from the docs and loop in the team for the rest.`, citations: [], confidence: 'high', ...none };
    }
    const blocks = [...prompt.matchAll(/\[([dm]:[0-9a-f-]+)\] [^\n]*\n<untrusted source="[^"]+">\n([\s\S]*?)\n<\/untrusted>/g)].map((m) => ({ id: m[1], text: m[2] }));
    const scored = blocks.map((b) => ({ ...b, score: overlapQuestion(question, b.text) })).sort((a, b) => b.score - a.score);
    const best = scored[0];
    if (BUG.test(question) && tools.find_known_issue) {
      const known = (await tools.find_known_issue.run({ query: question })) as { id: string; title: string; issueState: string | null }[];
      if (known.length) {
        return { notes: [], covered: true, decision: 'answer', answer: `The team is already tracking this (${known[0].issueState ?? 'open'}): ${known[0].title}. We'll post here when it ships.`, citations: [known[0].id], confidence: 'high', ...none };
      }
    }
    // "How do I get the app?" when the evidence has a different answer per platform: ask which one, once.
    const platforms = Object.entries(PLATFORM).filter(([, re]) => !re.test(question));
    const perPlatform = platforms.map(([name, re]) => ({ name, item: scored.find((b) => b.score >= 0.3 && re.test(b.text)) })).filter((p) => p.item);
    if (VAGUE_GET.test(question) && perPlatform.length === Object.keys(PLATFORM).length && !/This bot: Which one/.test(prompt)) {
      const ids = perPlatform.map((p) => p.item!.id);
      return { notes: ids.map((id) => ({ id, fits: 'yes', current: true, says: 'one platform' })), covered: false, decision: 'clarify', answer: `Which one are you on: ${perPlatform.map((p) => p.name).join(' or ')}?`, citations: ids, confidence: 'high', ...none };
    }
    if (best && best.score >= 0.6) {
      const sentence = best.text.split(/(?<=[.!?])\s+/).find((s) => overlapQuestion(question, s) > 0.3) ?? best.text.slice(0, 200);
      // A place to get something: the link goes in "links", copied from the evidence.
      const urls = /\b(get|download|install|link|where)\b/i.test(question) ? (best.text.match(URL) ?? []).slice(0, 1) : [];
      return {
        notes: [{ id: best.id, fits: 'yes', current: true, says: 'answers it' }],
        covered: true,
        decision: 'answer',
        answer: sentence.replace(URL, '').replace(/\s+/g, ' ').trim().slice(0, 400),
        citations: [best.id],
        confidence: 'high',
        links: urls.map((url) => ({ label: 'Link', url, evidenceId: best.id })),
        exists: REQUEST.test(question) ? 'yes' : 'unclear',
      };
    }
    return { notes: [], covered: false, decision: 'escalate', answer: '', citations: [], confidence: 'low', ...none };
  }
}

function overlapQuestion(question: string, text: string): number {
  const q = new Set(tokens(question));
  const t = new Set(tokens(text));
  if (!q.size) return 0;
  return sharedCount(q, t) / q.size;
}

/** Which tool a team member's question points at, and what to call it with. */
function teamChatLookup(said: string): { name: string; input: Record<string, unknown> } {
  const period = /\b(week|7 days)\b/i.test(said) ? '7d' : /\b90 days|quarter\b/i.test(said) ? '90d' : /\b(all time|ever)\b/i.test(said) ? 'all' : '30d';
  const person = said.match(/^what (?:has|did) ([A-Z][\w-]*) /)?.[1];
  if (person) return { name: 'member_activity', input: { period: 'all', who: person } };
  const quoted = said.match(/"([^"]{2,60})"/)?.[1];
  if (quoted) return { name: 'search_community', input: { period, subject: quoted, phrases: [quoted] } };
  if (/\b(how many (people|users|members)|(has|did) anyone|anyone (asked|wanted|reported|mentioned))\b/i.test(said)) return { name: 'search_community', input: { period: 'all', subject: said, phrases: [] } };
  if (/\b(most asked|common|top|asking|ask most)\b/i.test(said)) return { name: 'top_questions', input: { period } };
  if (/\b(waiting|attention|pending|to do|todo|need me)\b/i.test(said)) return { name: 'needs_attention', input: {} };
  if (/\b(bugs?|requests?|reports?|feedback)\b/i.test(said)) return { name: 'feedback', input: { period } };
  if (/\b(answered|handled|unanswered)\b/i.test(said)) return { name: 'support_activity', input: { period } };
  if (/\b(activity|active|busy|messages)\b/i.test(said)) return { name: 'community_activity', input: { period } };
  return { name: 'search_knowledge', input: { query: said } };
}
