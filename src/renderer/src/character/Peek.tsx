import type { CharacterState } from '../../../shared/schemas';
import { Portrait } from '../Portrait';
import type { ArtMap } from './art-map';
import { useDragMove } from './useDragMove';

/**
 * Somi peeking from a screen edge (Compact, or tucked while you work):
 * only the head shows, leaning in from the edge. State shows as motion and glow.
 */
export function Peek({
  art,
  side,
  state,
  done,
  reduced,
  onClick,
  onDouble,
  title,
}: {
  art: ArtMap;
  side: 'left' | 'right';
  state: CharacterState;
  done: boolean;
  reduced: boolean;
  onClick: () => void;
  onDouble?: () => void;
  title: string;
}) {
  const url = art['capri-cutout'];
  const drag = useDragMove(onClick, onDouble);
  const mood = done ? 'done' : state;
  return (
    <div className={`peek peek-${side}`}>
      <button
        className={`peek-head peek-${mood} ${reduced ? 'still' : ''}`}
        data-testid="face"
        data-state={state}
        data-peek={side}
        data-art={url ? 'image' : 'vector'}
        title={title}
        {...drag}
      >
        {url ? <img src={url} alt={`Somi is ${state}`} draggable={false} /> : <Portrait state={state} size={84} />}
      </button>
    </div>
  );
}
