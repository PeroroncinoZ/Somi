/**
 * Where the speech-bubble window sits (D-053): beside Somi on the side with
 * more room, its bottom near her head so bubbles grow upward from it, and
 * always inside the work area.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const BUBBLE_WIDTH = 320;
/** Height used before the renderer has measured the bubbles (e.g. the type-here bubble just opened). */
export const BUBBLE_MIN_HEIGHT = 64;

export function bubbleBounds(anchor: Rect, area: Rect, height: number, peeking: boolean): { bounds: Rect; side: 'left' | 'right' } {
  const width = BUBBLE_WIDTH;
  const h = Math.min(Math.max(height, BUBBLE_MIN_HEIGHT), area.height);
  const side = anchor.x + anchor.width / 2 > area.x + area.width / 2 ? 'left' : 'right';
  // The free-standing figure leaves transparent margins in its window; tuck the tail into them.
  const inset = peeking ? 4 : Math.round(anchor.width * 0.18);
  let x = side === 'left' ? anchor.x + inset - width : anchor.x + anchor.width - inset;
  x = Math.min(Math.max(x, area.x), area.x + area.width - width);
  const headY = anchor.y + anchor.height * (peeking ? 0.45 : 0.3);
  const y = Math.min(Math.max(Math.round(headY - h), area.y), area.y + area.height - h);
  return { bounds: { x: Math.round(x), y, width, height: h }, side };
}
