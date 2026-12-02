import { useEffect, useState } from 'react';

export const FRAME_MS = 160;

/** Steps through frame URLs (looping or holding the last); restarts when the frame list changes. */
export function useFrames(urls: string[], loop: boolean): string | undefined {
  const key = urls.join('|');
  const [pos, setPos] = useState({ key, i: 0 });
  const i = pos.key === key ? pos.i : 0;
  useEffect(() => {
    if (urls.length <= 1 || (!loop && i >= urls.length - 1)) return;
    const id = setTimeout(() => setPos({ key, i: (i + 1) % urls.length }), FRAME_MS);
    return () => clearTimeout(id);
  }, [key, i, loop, urls.length]);
  return urls[i];
}
