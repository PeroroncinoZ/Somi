import type { DisplayMode, TuckAfterMinutes } from '../shared/schemas';

/** No input for this long counts as a break, ending a stretch of continuous use. */
export const BREAK_SECONDS = 120;

export interface TuckInput {
  now: number;
  /** Seconds since the last keyboard/mouse input (Electron powerMonitor). */
  idleSeconds: number;
  minutes: TuckAfterMinutes;
  displayMode: DisplayMode;
  /** A task needs the user: Somi must stay out. */
  needsYou: boolean;
}

/**
 * Decides when Somi tucks into the screen edge: after the user has worked
 * continuously (never idle ≥ 2 min) for the chosen minutes. It comes back out
 * on a break, when something needs the user, on a callout, or on a click.
 * Driven only by real OS idle time and task state.
 */
export class TuckTracker {
  tucked = false;
  private activeSince: number | null = null;

  tick(i: TuckInput): 'tuck' | 'untuck' | null {
    if (i.idleSeconds >= BREAK_SECONDS) {
      this.activeSince = null;
      return this.set(false);
    }
    this.activeSince ??= i.now - i.idleSeconds * 1000;
    if (i.minutes === 0 || i.displayMode !== 'companion') return this.set(false);
    if (i.needsYou) {
      if (this.tucked) this.activeSince = i.now;
      return this.set(false);
    }
    if (!this.tucked && i.now - this.activeSince >= i.minutes * 60_000) return this.set(true);
    return null;
  }

  /** Callout, click, or Settings change: come out, and start a fresh stretch. */
  release(now: number): boolean {
    const was = this.tucked;
    this.tucked = false;
    this.activeSince = now;
    return was;
  }

  private set(tucked: boolean): 'tuck' | 'untuck' | null {
    if (tucked === this.tucked) return null;
    this.tucked = tucked;
    return tucked ? 'tuck' : 'untuck';
  }
}
