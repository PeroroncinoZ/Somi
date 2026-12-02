import type { Construct, Expression } from '../../../shared/expression';
import type { CharacterState } from '../../../shared/schemas';
import { Portrait } from '../Portrait';
import { faceArt, type ArtMap } from './art-map';

export const CONSTRUCT_NAME: Record<Construct, string> = { seori: 'Seori', sera: 'Sera' };
export const CONSTRUCT_AGENT: Record<Construct, string> = { seori: 'Muse', sera: 'Instinct' };

/**
 * Somi's face in an angular frame. Uses the local art when present, else the
 * original vector portrait. Expression and construct tags come only from
 * derived task state.
 */
export function FaceCard({
  art,
  expression,
  characterState,
  constructs,
  size,
}: {
  art: ArtMap;
  expression: Expression;
  characterState: CharacterState;
  constructs: Construct[];
  size: number;
}) {
  const url = faceArt(art, expression);
  return (
    <div
      className={`face-card face-${expression}`}
      data-testid="face"
      data-state={characterState}
      data-expression={expression}
      data-art={url ? 'image' : 'vector'}
      style={{ width: size, height: size }}
    >
      {url ? (
        <div className="face-frame">
          <img src={url} alt={`Somi is ${characterState}`} draggable={false} />
        </div>
      ) : (
        <Portrait state={characterState} size={size} />
      )}
      {constructs.length > 0 && (
        <div className="construct-tags" data-testid="constructs">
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
