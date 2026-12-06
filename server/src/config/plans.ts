/** The plans people can buy (docs/billing-plan.md). Scale is set by hand, with its own limits on the Subscription row. */
export const PLAN_IDS = ['team', 'growth', 'scale'] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export const SELF_SERVE_PLANS = ['team', 'growth'] as const;
export type SelfServePlan = (typeof SELF_SERVE_PLANS)[number];
export const INTERVALS = ['month', 'year'] as const;
export type Interval = (typeof INTERVALS)[number];

export interface Plan {
  id: PlanId;
  name: string;
  /** US dollars. */
  monthly: number;
  yearly: number;
  communities: number;
  /** Answers a month. Yearly plans get the same, counted per month. */
  answers: number;
}

export const PLANS: Record<PlanId, Plan> = {
  team: { id: 'team', name: 'Team', monthly: 49, yearly: 490, communities: 1, answers: 2_000 },
  growth: { id: 'growth', name: 'Growth', monthly: 99, yearly: 990, communities: 3, answers: 5_000 },
  // Placeholders: a Scale subscription carries its own limits.
  scale: { id: 'scale', name: 'Scale', monthly: 0, yearly: 0, communities: 10, answers: 10_000 },
};

export const TRIAL_DAYS = 7;
