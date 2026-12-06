/**
 * Replays recorded memory-referee calls through other models, on identical inputs.
 *
 *   npx tsx evals/referee-replay.ts <referee-calls.jsonl> [--models judge,gate,opus] [--out file.json]
 *
 * The file comes from an eval run (evals/instrument.ts writes traces/referee-calls.jsonl). Each
 * recorded `memory_judge` decision is the reference. Every call is asked again, with today's system
 * prompt, of:
 * - judge: the referee's model now (`memory_judge`, Sonnet by default);
 * - gate: Haiku's first look (`memory_gate`), scored the way core/memory.ts uses it: a comparison
 *   it settles skips the referee, so settling one where the reference changed something is a miss;
 * - opus: Opus again, to show how often the reference model disagrees with itself (the noise floor).
 */
import fs from 'node:fs';

const { AnthropicLlm } = await import('../src/adapters/llm/anthropic');
const { costUsd } = await import('../src/config/models');
const { memoryJudgeSchema, MEMORY_JUDGE_SYSTEM } = await import('../src/core/prompts');
const { CHANGES, gateSettles } = await import('../src/core/memory');

const args = process.argv.slice(2);
const file = args[0];
if (!file) throw new Error('usage: referee-replay.ts <referee-calls.jsonl> [--models judge,gate,opus] [--out file.json]');
const models = (args.includes('--models') ? args[args.indexOf('--models') + 1] : 'judge,gate').split(',');
const outFile = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;

interface Call { suite: string; route: string; model: string; schemaName: string; system: string; prompt: string; output: { decisions: { id: string; relation: string }[] } | null }
const calls = fs
  .readFileSync(file, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as Call)
  // The referee's own first answers: not doc reconciliation, not its retries for skipped items, not a gate's.
  .filter((c) => c.route === 'memory_judge' && c.schemaName === 'memory_judge' && !c.prompt.includes('Your last answer had no decision') && c.output);

/** What each relation does in core/memory.ts fileCard: "adds" and "unrelated" both leave a card alone; "replaces" and "withdraws" both retire it. */
const EFFECT: Record<string, string> = { same: 'known', replaces: 'retire', withdraws: 'retire', disputed: 'dispute', adds: 'none', unrelated: 'none' };
const norm = (id: string) => id.toLowerCase().replace(/[^a-z0-9]/g, '');
const decisionsOf = (out: Call['output']) => new Map((out?.decisions ?? []).map((d) => [norm(d.id), { relation: d.relation, reason: '' }]));

/** The keys the prompt shows: the new card's, and each existing card's ("key: Entity / attribute"). */
function keysOf(prompt: string) {
  const key = (e: string, a: string) => ({ entity: e === '?' ? null : e, attribute: a === '?' ? null : a });
  const neu = prompt.match(/^NEW fact \([^\n]*?; key: (.*?) \/ (.*?)(?: \([^)]*\))?; applies/m);
  const memories = [...prompt.matchAll(/^\[(m\d+)\][^\n]*?; key: (.*?) \/ (.*?)(?: \([^)]*\))?; applies/gm)].map((m) => ({ ref: m[1], ...key(m[2], m[3]) }));
  const chunks = [...prompt.matchAll(/^\[(c\d+)\] docs /gm)].map((m) => m[1]);
  return { card: neu ? key(neu[1], neu[2]) : { entity: null, attribute: null }, memories, refs: [...memories.map((m) => m.ref), ...chunks] };
}

let usd = 0;
const llm = new AnthropicLlm({
  record: async (u) => {
    usd += costUsd(u.model, u.inputTokens, u.outputTokens);
  },
});

const ROUTES: Record<string, { route: 'memory_judge' | 'memory_gate'; model?: string }> = {
  judge: { route: 'memory_judge' },
  gate: { route: 'memory_gate' },
  opus: { route: 'memory_judge', model: 'claude-opus-5-5' },
};

async function ask(kind: string, prompt: string) {
  const spec = ROUTES[kind];
  const saved = process.env.MODEL_MEMORY_JUDGE;
  for (let attempt = 1; ; attempt++) {
    try {
      if (spec.model) process.env.MODEL_MEMORY_JUDGE = spec.model;
      const out = await llm.structured({ route: spec.route, workspaceId: 'replay', schemaName: 'memory_judge', schema: memoryJudgeSchema, system: MEMORY_JUDGE_SYSTEM, prompt, maxOutputTokens: 900 });
      return out as Call['output'];
    } catch (err) {
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 5_000 * attempt));
    } finally {
      if (spec.model && saved === undefined) delete process.env.MODEL_MEMORY_JUDGE;
      else if (spec.model) process.env.MODEL_MEMORY_JUDGE = saved;
    }
  }
}

async function pmap<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

// The opus replay swaps an env var per call, so it can't run alongside the judge replay: one model at a time.
const results: Record<string, { items: number; agree: number; changeAgree: number; effectAgree: number; refChanges: number; caught: number; calls: number; settled: number; misses: { suite: string; ref: string; reference: string; got: string }[]; disagreements: { ref: string; reference: string; got: string }[] }> = {};
for (const kind of models) {
  const r: (typeof results)[string] = { items: 0, agree: 0, changeAgree: 0, effectAgree: 0, refChanges: 0, caught: 0, calls: 0, settled: 0, misses: [], disagreements: [] };
  results[kind] = r;
  const outs = await pmap(calls, kind === 'opus' ? 1 : 6, (c) => ask(kind, c.prompt));
  calls.forEach((c, i) => {
    const reference = decisionsOf(c.output);
    const got = decisionsOf(outs[i]);
    const { card, memories, refs } = keysOf(c.prompt);
    r.calls++;
    const settles = kind === 'gate' && gateSettles(outs[i] ? got : null, refs, card as never, memories as never);
    if (settles) r.settled++;
    for (const ref of refs) {
      const want = reference.get(ref)?.relation ?? '(none)';
      const have = got.get(ref)?.relation ?? '(none)';
      r.items++;
      if (want === have) r.agree++;
      else r.disagreements.push({ ref: `${c.suite}:${i}:${ref}`, reference: want, got: have });
      if (CHANGES.has(want) === CHANGES.has(have)) r.changeAgree++;
      if (EFFECT[want] === EFFECT[have]) r.effectAgree++;
      if (CHANGES.has(want)) {
        r.refChanges++;
        // For the gate, a change counts as caught when the comparison goes on to the referee.
        if (kind === 'gate' ? !settles : CHANGES.has(have)) r.caught++;
        if (kind === 'gate' && settles) r.misses.push({ suite: c.suite, ref: `${i}:${ref}`, reference: want, got: have });
      }
    }
  });
}

const pctOf = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : 100);
const summary = Object.fromEntries(
  Object.entries(results).map(([k, r]) => [
    k,
    {
      calls: r.calls,
      items: r.items,
      exactAgreementPct: pctOf(r.agree, r.items),
      changeVsNoChangeAgreementPct: pctOf(r.changeAgree, r.items),
      sameEffectPct: pctOf(r.effectAgree, r.items),
      referenceChanges: r.refChanges,
      changesCaughtPct: pctOf(r.caught, r.refChanges),
      ...(k === 'gate' ? { callsSettledWithoutReferee: r.settled, settledPct: pctOf(r.settled, r.calls), misses: r.misses } : {}),
      disagreements: r.disagreements,
    },
  ]),
);
console.log(JSON.stringify({ calls: calls.length, usd: Math.round(usd * 1000) / 1000, summary }, null, 2));
if (outFile) fs.writeFileSync(outFile, JSON.stringify({ calls: calls.length, usd, summary }, null, 2));
