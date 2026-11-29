export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** Manually advanced clock for deterministic tests. */
export class ManualClock implements Clock {
  private t: number;
  constructor(start: string | number = '2026-01-20T17:00:00.000Z') {
    this.t = typeof start === 'number' ? start : Date.parse(start);
  }
  now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

export const iso = (d: Date): string => d.toISOString();
