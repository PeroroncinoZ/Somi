import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

export const DOUBLE_CLICK_MS = 260;

/**
 * Tells a single click from a double click: a single click fires after a short
 * wait unless a second click arrives first. Without a double-click handler,
 * single clicks fire immediately.
 */
export function makeClickSorter(
  onClick: () => void,
  onDouble: (() => void) | undefined,
  timers: { set: (fn: () => void, ms: number) => unknown; clear: (h: unknown) => void } = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  },
): () => void {
  let pending: unknown = null;
  return () => {
    if (!onDouble) return onClick();
    if (pending !== null) {
      timers.clear(pending);
      pending = null;
      onDouble();
      return;
    }
    pending = timers.set(() => {
      pending = null;
      onClick();
    }, DOUBLE_CLICK_MS);
  };
}

/**
 * Press-and-drag moves the companion window (main moves it from screen
 * coordinates); a press without movement is a click, two quick ones a double
 * click. Keyboard activation (Enter/Space) still clicks.
 */
export function useDragMove(onClick: () => void, onDouble?: () => void) {
  const pressed = useRef(false);
  const latest = useRef({ onClick, onDouble });
  useEffect(() => {
    latest.current = { onClick, onDouble };
  });
  const sorter = useRef<(() => void) | null>(null);
  const hasDouble = Boolean(onDouble);
  const send = (phase: 'start' | 'move' | 'end', e: PointerEvent) => window.somi.companionDrag(phase, Math.round(e.screenX), Math.round(e.screenY));
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      pressed.current = true;
      void send('start', e);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (pressed.current) void send('move', e);
    },
    onPointerUp: async (e: PointerEvent<HTMLElement>) => {
      if (!pressed.current) return;
      pressed.current = false;
      const res = await send('end', e);
      if (!res.ok || (res.value as { moved?: boolean } | null)?.moved) return;
      sorter.current ??= makeClickSorter(
        () => latest.current.onClick(),
        hasDouble ? () => (latest.current.onDouble ?? latest.current.onClick)() : undefined,
      );
      sorter.current();
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      if (!pressed.current) return;
      pressed.current = false;
      void send('end', e);
    },
    // Pointer clicks are handled above; only keyboard-initiated clicks (detail 0) land here.
    onClick: (e: MouseEvent) => {
      if (e.detail === 0) latest.current.onClick();
    },
  };
}
