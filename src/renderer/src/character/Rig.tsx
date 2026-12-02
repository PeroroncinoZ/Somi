import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { Expression } from '../../../shared/expression';
import type { CharacterState } from '../../../shared/schemas';
import { blinkGapMs, IDLE_ACTIONS, idleActionsEnabled, idleGapMs, lookAngle, pickIdleAction, type IdleAction } from './idle';

const Pointer = z.object({ dx: z.number().finite(), dy: z.number().finite() });
const SHARDS = [
  [-70, -60], [65, -70], [-90, 10], [90, 0], [-40, -95], [45, 60], [-60, 70], [20, -100],
] as const;

/**
 * Cut-out puppet of the standing figure: three clipped copies of the same
 * image (body, extended arm, head) so the head and arm move on their own
 * around the neck and shoulder. Adds blinking, breathing, a head turn toward
 * the pointer, and idle actions. All motion stops under Reduced Motion.
 */
export function Rig({ url, state, expression, reduced }: { url: string; state: CharacterState; expression: Expression; reduced: boolean }) {
  const action = useIdleActions(idleActionsEnabled(state, expression, reduced));
  const blink = useBlink(!reduced);
  const look = usePointerLook(!reduced && (state === 'idle' || state === 'waiting' || state === 'listening') && action !== 'look');
  const img = <img src={url} alt="" draggable={false} />;
  return (
    <div className={`rig st-${state} ${action ? `do-${action}` : ''}`} data-action={action ?? ''} role="img" aria-label={`Somi is ${state}`}>
      <div className="part part-body">{img}</div>
      {/* Arm: upper arm > forearm > hand, nested so each joint bends relative to its parent. */}
      <div className="part part-arm">
        <div className="act">
          <span className="seg seg-upper">{img}</span>
          <div className="part fore">
            <div className="act">
              <span className="seg seg-fore">{img}</span>
              <div className="part hand">
                <div className="act">
                  <span className="seg seg-hand">{img}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="part part-head">
        <div className="look" style={{ rotate: `${look}deg` }}>
          <div className="act">
            {img}
            <span className="eye-glow l" />
            <span className="eye-glow r" />
            <span className="lids" key={blink}>
              <i className="lid l" />
              <i className="lid r" />
            </span>
          </div>
        </div>
      </div>
      <div className="streaks" aria-hidden>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <i key={i} />
        ))}
      </div>
      <div className="shards" aria-hidden>
        {SHARDS.map(([dx, dy], i) => (
          <i key={i} style={{ '--dx': `${dx}px`, '--dy': `${dy}px`, animationDelay: `${i * 25}ms` } as React.CSSProperties} />
        ))}
      </div>
    </div>
  );
}

function useIdleActions(enabled: boolean): IdleAction | null {
  const [action, setAction] = useState<IdleAction | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let prev: IdleAction | null = null;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = (delay: number) => {
      timer = setTimeout(() => {
        const next = pickIdleAction(prev, Math.random());
        prev = next;
        setAction(next);
        timer = setTimeout(() => {
          setAction(null);
          schedule(idleGapMs(Math.random()));
        }, IDLE_ACTIONS[next]);
      }, delay);
    };
    schedule(2500 + Math.random() * 3000); // first one soon after settling into idle
    return () => {
      clearTimeout(timer);
      setAction(null);
    };
  }, [enabled]);
  return enabled ? action : null;
}

function useBlink(enabled: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(() => {
        setN((x) => x + 1);
        next();
      }, blinkGapMs(Math.random()));
    };
    next();
    return () => clearTimeout(timer);
  }, [enabled]);
  return n;
}

function usePointerLook(enabled: boolean): number {
  const [angle, setAngle] = useState(0);
  useEffect(
    () =>
      window.somi.onPointer((raw) => {
        const p = Pointer.safeParse(raw);
        if (p.success) setAngle(Math.round(lookAngle(p.data.dx, p.data.dy) * 2) / 2);
      }),
    [],
  );
  return enabled ? angle : 0;
}
