import type { Sim } from './harness';

export interface Scenario {
  id: string;
  title: string;
  /** Scenarios that also run against real models in `sim:live`. */
  live?: boolean;
  run(sim: Sim): Promise<void>;
}
