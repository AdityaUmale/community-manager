/**
 * Dry run of `memory.relearn_held` for one workspace: for each held memory, what learning it
 * again would do (the writer's new cards, and what the referee would replace, withdraw or dispute),
 * without changing any memory. It queues nothing; the only rows it writes are the model usage
 * the daily budget counts. Run it, review the list with the founder, then queue the real job.
 *   npx tsx scripts/relearn-held-dry-run.ts <workspaceId>
 */
import { productionContext } from '../src/entry/context';
import type { Ctx } from '../src/core/context';
import { relearn } from '../src/jobs/handlers';

const workspaceId = process.argv[2];
if (!workspaceId) {
  console.error('Usage: npx tsx scripts/relearn-held-dry-run.ts <workspaceId>');
  process.exit(1);
}

const { ctx, queue } = productionContext('worker');
const readOnly: Ctx = {
  ...ctx,
  queue: {
    enqueue: async (name) => {
      throw new Error(`Dry run: refused to queue ${name}`);
    },
  },
};

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
try {
  const { count, proposals } = await relearn(readOnly, workspaceId, 'held', { dryRun: true });
  console.log(`${count} held memories in ${workspaceId}. Nothing was changed.\n`);
  proposals.forEach((p, i) => {
    console.log(`${i + 1}. ${p.id}`);
    console.log(`   Team said: ${JSON.stringify(p.teamText.slice(0, 300))}`);
    if (p.memberQuestion) console.log(`   In reply to: ${JSON.stringify(p.memberQuestion.slice(0, 200))}`);
    console.log(`   Held because: ${p.heldBecause ?? '(no reason stored)'}`);
    if (p.outcome === 'one_off') console.log('   Would become: nothing (a one-off), and the held memory is retired');
    if (p.outcome === 'held') console.log(`   Would stay held: ${p.problem}`);
    if (p.outcome === 'cards') {
      if (p.problem) console.log(`   Kept as written (a correction), although: ${p.problem}`);
      for (const c of p.cards) {
        const dates = [c.validFrom && `from ${day(c.validFrom)}`, c.validUntil && `until ${day(c.validUntil)}`, c.expectedAt && `planned for ${day(c.expectedAt)}`, c.reviewBy && `review by ${day(c.reviewBy)}`].filter(Boolean).join(', ');
        console.log(`   Would become: ${JSON.stringify(c.statement)} [${c.key}${dates ? `; ${dates}` : ''}]`);
        for (const r of c.referee) console.log(`     referee: ${r}`);
      }
    }
    console.log('');
  });
} finally {
  await queue.close();
  await ctx.db.$disconnect();
}
