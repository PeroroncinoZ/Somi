import { useEffect } from 'react';
import type { Construct, Expression } from '../../../shared/expression';
import type { CharacterState } from '../../../shared/schemas';
import { Portrait } from '../Portrait';
import type { ArtMap } from './art-map';
import { CONSTRUCT_AGENT, CONSTRUCT_NAME } from './FaceCard';
import { derivePose, resolvePose } from './pose';
import { Rig } from './Rig';
import { useDragMove } from './useDragMove';
import { useFrames } from './useFrames';

/**
 * The free-standing character (no box): full-body cutout, or the reach pose
 * for big moments. Motion and glow come from the real character state.
 * Only the figure takes the mouse; the rest of the window lets clicks through.
 */
export function Character({
  art,
  state,
  expression,
  constructs,
  reduced,
  onClick,
  onDouble,
  title,
}: {
  art: ArtMap;
  state: CharacterState;
  expression: Expression;
  constructs: Construct[];
  reduced: boolean;
  onClick: () => void;
  onDouble?: () => void;
  title: string;
}) {
  const resolved = resolvePose(derivePose(state, expression, reduced), art);
  const url = useFrames(resolved?.urls ?? [], resolved?.pose.loop ?? false);
  const drag = useDragMove(onClick, onDouble);
  const pose = resolved?.pose;
  useEffect(() => () => void window.somi.companionHit(false), []);

  return (
    <div className={`stage aura-${pose?.aura ?? 'none'}`}>
      <div className="aura" />
      <button
        className={`figure figure-${pose?.kind ?? 'vector'} motion-${pose?.motion ?? (reduced ? 'none' : 'float')}`}
        // Remount on pose change so the pop-in plays once.
        key={pose?.kind ?? 'vector'}
        data-testid="face"
        data-state={state}
        data-expression={expression}
        data-pose={pose?.kind ?? 'vector'}
        data-motion={pose?.motion ?? 'none'}
        data-art={url ? 'image' : 'vector'}
        title={title}
        onMouseEnter={() => void window.somi.companionHit(true)}
        onMouseLeave={() => void window.somi.companionHit(false)}
        {...drag}
      >
        {url && pose?.kind === 'stand' ? (
          <Rig url={url} state={state} expression={expression} reduced={reduced} />
        ) : url ? (
          <img src={url} alt={`Somi is ${state}`} draggable={false} />
        ) : (
          <Portrait state={state} size={150} />
        )}
      </button>
      <div className="ground" />
      {constructs.length > 0 && (
        <div className="construct-float" data-testid="constructs">
          {constructs.map((c) => (
            <span key={c} className={`construct-tag construct-${c}`} title={`${CONSTRUCT_NAME[c]} (${CONSTRUCT_AGENT[c]}) is working on a task`}>
              {CONSTRUCT_NAME[c]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
