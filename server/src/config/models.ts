/** One model per LLM route, each overridable by its own env var. */
export type Route = 'classify' | 'attachments' | 'answer' | 'merge_judge' | 'draft' | 'facts' | 'profile' | 'memory_gate' | 'memory_judge' | 'releases' | 'team_chat';

export type Effort = 'low' | 'medium' | 'high';

const DEFAULT_MODEL = 'claude-haiku-5-5';

const ENV_BY_ROUTE: Record<Route, string> = {
  classify: 'MODEL_CLASSIFY',
  attachments: 'MODEL_ATTACHMENTS',
  answer: 'MODEL_ANSWER',
  merge_judge: 'MODEL_MERGE_JUDGE',
  draft: 'MODEL_DRAFT',
  facts: 'MODEL_FACTS',
  profile: 'MODEL_PROFILE',
  memory_gate: 'MODEL_MEMORY_GATE',
  memory_judge: 'MODEL_MEMORY_JUDGE',
  releases: 'MODEL_RELEASES',
  team_chat: 'MODEL_TEAM_CHAT',
};

/**
 * Routes whose default isn't Haiku. The memory referee decides what a new fact replaces; a wrong
 * call corrupts what the bot knows until someone notices, so it gets a stronger model than Haiku:
 * Sonnet, at half Opus's price. Haiku's first look
 * (`memory_gate`) sends it only the comparisons that may change something. Sonnet on classify,
 * answer and facts was tried and dropped for cost.
 */
const DEFAULT_BY_ROUTE: Partial<Record<Route, string>> = { memory_judge: 'claude-sonnet-5-5' };

/**
 * Thinking effort per route. Classifying decides whether a message is answered or filed, answering
 * judges coverage, scope and which link to give, and the memory writer's mistakes persist, so these
 * three think a little more; on Haiku that costs little. So does the team's chat in the approvals
 * channel, which decides whether a message is a fact to save. `EFFORT_<ROUTE>` overrides.
 */
const EFFORT_BY_ROUTE: Partial<Record<Route, Effort>> = { classify: 'medium', answer: 'medium', facts: 'medium', team_chat: 'medium' };

/**
 * A history import classifies up to thousands of old messages on its own small allowance, so every
 * import call runs on Haiku (`MODEL_IMPORT` overrides).
 */
export function modelFor(route: Route, budget: 'daily' | 'import' = 'daily'): string {
  if (budget === 'import') return process.env.MODEL_IMPORT?.trim() || DEFAULT_MODEL;
  return process.env[ENV_BY_ROUTE[route]]?.trim() || DEFAULT_BY_ROUTE[route] || DEFAULT_MODEL;
}

export function effortFor(route: Route, budget: 'daily' | 'import' = 'daily'): Effort {
  const set = process.env[`EFFORT_${route.toUpperCase()}`]?.trim();
  if (set === 'low' || set === 'medium' || set === 'high') return set;
  return budget === 'import' ? 'low' : EFFORT_BY_ROUTE[route] ?? 'low';
}

/** USD per million tokens (input, output). Source: Anthropic price list, cached 2026-10-06. */
const PRICES: Record<string, [number, number]> = {
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-sonnet-5-5': [2, 10],
  'claude-opus-5-5': [4, 20],
  'text-embedding-3-small': [0.02, 0],
};

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const [inp, out] = PRICES[model] ?? [4, 20];
  return (inputTokens * inp + outputTokens * out) / 1_000_000;
}
