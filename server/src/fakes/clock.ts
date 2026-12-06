import type { Clock } from '../ports';

export class FakeClock implements Clock {
  private t: number;
  constructor(start = '2026-10-01T09:00:00Z') {
    this.t = new Date(start).getTime();
  }
  now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
  set(iso: string): void {
    this.t = new Date(iso).getTime();
  }
}

export const systemClock: Clock = { now: () => new Date() };
