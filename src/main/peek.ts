import type { Rectangle } from 'electron';

export type PeekSide = 'left' | 'right';
export const PEEK_SIZE = { width: 120, height: 150 };

/** Nearest left/right edge of the work area for a window centred at cx. */
export function nearestSide(cx: number, area: Rectangle): PeekSide {
  return cx - area.x < area.x + area.width - cx ? 'left' : 'right';
}

/** Peek window flush against one edge, vertically centred on cy and kept on screen. */
export function peekBounds(side: PeekSide, area: Rectangle, cy: number): Rectangle {
  const { width, height } = PEEK_SIZE;
  const x = side === 'right' ? area.x + area.width - width : area.x;
  const y = Math.round(Math.min(Math.max(cy - height / 2, area.y), area.y + area.height - height));
  return { x, y, width, height };
}

export const JUMP_MS = 460;

/**
 * Window position along a jump from `from` to `to` at t ∈ [0, 1]: eased
 * sideways travel plus a parabolic arc `arc` px high.
 */
export function jumpPoint(from: { x: number; y: number }, to: { x: number; y: number }, t: number, arc: number): { x: number; y: number } {
  const c = Math.min(1, Math.max(0, t));
  const ease = c < 0.5 ? 2 * c * c : 1 - (-2 * c + 2) ** 2 / 2;
  return {
    x: Math.round(from.x + (to.x - from.x) * ease),
    y: Math.round(from.y + (to.y - from.y) * c - arc * 4 * c * (1 - c)),
  };
}
