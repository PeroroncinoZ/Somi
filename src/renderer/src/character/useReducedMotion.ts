import { useEffect, useState } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

/** Reduced when Somi's own setting is on OR macOS Reduce Motion is on. */
export function effectiveReducedMotion(setting: boolean | undefined, os: boolean): boolean {
  return Boolean(setting) || os;
}

/**
 * Follows the OS setting live, combines it with Somi's in-app setting, and
 * marks <html data-motion> so CSS turns every animation off.
 */
export function useReducedMotion(setting?: boolean): boolean {
  const [os, setOs] = useState(() => window.matchMedia?.(QUERY).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(QUERY);
    if (!mq) return;
    const on = () => setOs(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const reduced = effectiveReducedMotion(setting, os);
  useEffect(() => {
    document.documentElement.dataset.motion = reduced ? 'reduced' : 'full';
  }, [reduced]);
  return reduced;
}
