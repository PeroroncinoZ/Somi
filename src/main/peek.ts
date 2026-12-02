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

export const DASH_MS = 380;

/**
 * Double-click dash: the companion window briefly stretches across the gap
 * between where Somi stands and the peek spot at the screen edge, so red
 * streaks can shoot all the way there. Returns that span and where the
 * figure (offsetX) and the landing spot (targetX) sit inside it.
 */
export function dashSpan(start: Rectangle, target: Rectangle): { bounds: Rectangle; offsetX: number; targetX: number } {
  const x0 = Math.min(start.x, target.x);
  const x1 = Math.max(start.x + start.width, target.x + target.width);
  return {
    bounds: { x: x0, y: start.y, width: x1 - x0, height: start.height },
    offsetX: start.x - x0,
    targetX: target.x - x0,
  };
}
