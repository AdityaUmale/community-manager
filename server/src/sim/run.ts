import { performance } from 'node:perf_hooks';
import { Sim, simDb, type SimMode } from './harness';
import { scenarios } from './scenarios';

/**
 * Runs simulation scenarios and prints a pass/fail table.
 *   tsx src/sim/run.ts --mode offline            all scenarios with fakes
 *   tsx src/sim/run.ts --mode live               the live subset with real Claude + OpenAI
 *   tsx src/sim/run.ts --only S8,S10             a subset
 */
const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}
const mode = (flag('--mode') ?? 'offline') as SimMode;
if (mode !== 'offline' && mode !== 'live') throw new Error(`--mode must be offline or live, got ${mode}`);
const only = flag('--only')?.split(',') ?? null;

const selected = scenarios.filter((s) => {
  if (only) return only.includes(s.id);
  return mode === 'live' ? s.live : true;
});
const rows: { id: string; title: string; ok: boolean; ms: number; error?: string }[] = [];

for (const scenario of selected) {
  const t0 = performance.now();
  const sim = await Sim.create(mode);
  try {
    await scenario.run(sim);
    rows.push({ id: scenario.id, title: scenario.title, ok: true, ms: performance.now() - t0 });
  } catch (err) {
    rows.push({ id: scenario.id, title: scenario.title, ok: false, ms: performance.now() - t0, error: err instanceof Error ? (err.stack ?? err.message) : String(err) });
  } finally {
    await sim.close();
  }
}

console.log(`\nSimulation (${mode})`);
console.log('ID    Result  Time     Scenario');
for (const r of rows) console.log(`${r.id.padEnd(5)} ${r.ok ? 'PASS  ' : 'FAIL  '}  ${(r.ms / 1000).toFixed(1).padStart(5)}s  ${r.title}`);
for (const r of rows.filter((x) => !x.ok)) console.log(`\n✗ ${r.id} ${r.title}\n${r.error}`);
const failed = rows.filter((r) => !r.ok).length;
console.log(`\n${rows.length - failed}/${rows.length} passed`);
await simDb().$disconnect();
process.exit(failed ? 1 : 0);
