import type { Expression } from '../../../shared/expression';
import type { CharacterState } from '../../../shared/schemas';

/**
 * Little things Somi does while idle. They play only in the idle state (never
 * implying work is happening) and never under Reduced Motion.
 */
export const IDLE_ACTIONS = {
  look: 2400, // looks around, left then right
  wave: 2300, // waves at you
  glitch: 800, // construct glitch: RGB split and shards
  hop: 950, // squash-and-stretch hop
  stretch: 2100, // stretches up, arm out
  spark: 1300, // shards burst out, head tilt
  claw: 2300, // clawed hand up by the face, snapping between poses (reference clip ~62–63 s)
  flicker: 1000, // glitch-step sideways with red streaks (reference clip ~60 s)
} as const;
export type IdleAction = keyof typeof IDLE_ACTIONS;
const ALL = Object.keys(IDLE_ACTIONS) as IdleAction[];

export function idleActionsEnabled(state: CharacterState, expression: Expression, reduced: boolean): boolean {
  return !reduced && state === 'idle' && expression === 'calm';
}

/** Next action from a random number in [0, 1); never the same twice in a row. */
export function pickIdleAction(prev: IdleAction | null, r: number): IdleAction {
  const pool = ALL.filter((a) => a !== prev);
  return pool[Math.min(pool.length - 1, Math.floor(r * pool.length))]!;
}

/** Pause between idle actions: 6–14 s. */
export function idleGapMs(r: number): number {
  return 6000 + Math.round(r * 8000);
}

/** Pause between blinks: 2.2–6.5 s. */
export function blinkGapMs(r: number): number {
  return 2200 + Math.round(r * 4300);
}

/** Head tilt toward the pointer (degrees), from its offset to the companion in screen px. */
export function lookAngle(dx: number, dy: number): number {
  if (Math.hypot(dx, dy) > 900) return 0; // far away: look ahead
  return Math.max(-7, Math.min(7, dx / 70));
}

/** Whether the pointer is within `margin` px of the companion window (offsets as sent by main). */
export function isPointerNear(dx: number, dy: number, width: number, height: number, margin = 70): boolean {
  const x = dx + width / 2;
  const y = dy + height * 0.25;
  return x > -margin && x < width + margin && y > -margin && y < height + margin;
}
