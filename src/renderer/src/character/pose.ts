import type { Expression } from '../../../shared/expression';
import type { CharacterState } from '../../../shared/schemas';

/** Body motion, applied with CSS; 'none' under Reduced Motion. */
export type Motion = 'float' | 'lean' | 'bob' | 'sway' | 'hop' | 'cheer' | 'shake' | 'none';
export type Aura = 'none' | 'blue' | 'purple' | 'pink' | 'magenta' | 'constructs';

export interface Pose {
  /** stand = full-body cutout; reach = the transparent reach-toward-you pose. */
  kind: 'stand' | 'reach';
  /** Art stems played in order (one stem = still image). */
  frames: string[];
  loop: boolean;
  motion: Motion;
  aura: Aura;
}

const STAND = ['capri-cutout'];

/**
 * The free-standing character's pose for the real character state. Big
 * moments switch to the reach pose (needs you → grab toward you, done →
 * wave then happy); the rest stay standing and differ by motion and glow.
 * Reduced Motion keeps only the final still frame and no motion.
 */
export function derivePose(state: CharacterState, expression: Expression, reduced: boolean): Pose {
  const pose = basePose(state, expression);
  if (!reduced) return pose;
  return { ...pose, frames: pose.frames.slice(-1), loop: false, motion: 'none' };
}

function basePose(state: CharacterState, expression: Expression): Pose {
  switch (state) {
    case 'idle':
      return expression === 'smug'
        ? { kind: 'reach', frames: ['intro-wave1', 'intro-wave2', 'intro-wave3', 'intro-wave2', 'intro-wave3', 'intro-happy'], loop: false, motion: 'cheer', aura: 'blue' }
        : { kind: 'stand', frames: STAND, loop: false, motion: 'float', aura: 'none' };
    case 'planning':
      return { kind: 'stand', frames: STAND, loop: false, motion: 'lean', aura: 'blue' };
    case 'working':
      return { kind: 'stand', frames: STAND, loop: false, motion: 'bob', aura: expression === 'many' ? 'constructs' : 'blue' };
    case 'waiting':
      return { kind: 'stand', frames: STAND, loop: false, motion: 'sway', aura: 'purple' };
    case 'needs-input':
      return { kind: 'reach', frames: ['intro-grab'], loop: false, motion: 'hop', aura: 'pink' };
    case 'error':
      return { kind: 'stand', frames: STAND, loop: false, motion: 'shake', aura: 'magenta' };
    case 'speaking':
      return { kind: 'reach', frames: ['intro-mouth1', 'intro-mouth2', 'intro-mouth3', 'intro-mouth2'], loop: true, motion: 'none', aura: 'blue' };
    case 'listening':
      return { kind: 'stand', frames: STAND, loop: false, motion: 'lean', aura: 'blue' };
  }
}

/** Frames available in the art map; a reach pose with missing art falls back to standing. */
export function resolvePose(pose: Pose, art: Readonly<Record<string, string>>): { pose: Pose; urls: string[] } | null {
  const urls = pose.frames.map((f) => art[f]);
  if (urls.every((u): u is string => typeof u === 'string')) return { pose, urls };
  const stand = art['capri-cutout'];
  if (!stand) return null; // no art at all → vector portrait
  return { pose: { ...pose, kind: 'stand', frames: STAND, loop: false }, urls: [stand] };
}
