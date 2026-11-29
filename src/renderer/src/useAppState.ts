import { useEffect, useState } from 'react';
import { AppState } from '../../shared/schemas';

/** Subscribes to main's state broadcasts; drops anything that fails validation. */
export function useAppState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null);
  useEffect(() => {
    const accept = (raw: unknown) => {
      const parsed = AppState.safeParse(raw);
      if (parsed.success) setState(parsed.data);
    };
    const off = window.somi.onState(accept);
    void window.somi.getState().then((r) => r.ok && accept(r.value));
    return off;
  }, []);
  return state;
}

/** Display-only clock for relative times; never drives task state. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function relative(iso: string | null, now: number): string {
  if (!iso) return '—';
  const s = Math.round((Date.parse(iso) - now) / 1000);
  const abs = Math.abs(s);
  const txt = abs < 60 ? `${abs}s` : abs < 3600 ? `${Math.round(abs / 60)}m` : `${Math.round(abs / 3600)}h`;
  return s >= 0 ? `in ${txt}` : `${txt} ago`;
}
