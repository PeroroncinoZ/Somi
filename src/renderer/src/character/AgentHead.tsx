import type { Lane } from '../../../shared/board';
import { Portrait } from '../Portrait';
import { ART } from './art';
import { AGENT_ART } from './art-map';

export const AGENT_NAME: Record<Lane, string> = { core: 'Somi', seori: 'Seori', sera: 'Sera' };
const VECTOR_ACCENT: Record<Lane, string> = { core: 'var(--blue)', seori: 'var(--pink)', sera: 'var(--purple-soft)' };

/**
 * A head in the pink frame: a crop of the design cutout, else the
 * palette-swapped face, else the vector portrait. Used on the Agents board
 * and in speech bubbles.
 */
export function AgentHead({ lane, active, size = 76, className = '' }: { lane: Lane; active: boolean; size?: number; className?: string }) {
  const { stem, crop, fallback } = AGENT_ART[lane];
  const cutout = ART[stem];
  const face = ART[fallback.stem];
  return (
    <div className={`agent-head head-${lane} ${active ? 'active' : ''} ${className}`} data-art={cutout ? 'design' : face ? 'image' : 'vector'}>
      {cutout ? (
        <div className="agent-head-frame">
          <img className="crop" src={cutout} alt={AGENT_NAME[lane]} draggable={false} style={{ width: `${crop.width}%`, left: `${crop.left}%`, top: `${crop.top}%` }} />
        </div>
      ) : face ? (
        <div className="agent-head-frame">
          <img src={face} alt={AGENT_NAME[lane]} draggable={false} />
          {fallback.tint && <div className="agent-tint" style={{ background: fallback.tint }} />}
        </div>
      ) : (
        <div style={{ ['--accent' as string]: VECTOR_ACCENT[lane] }}>
          <Portrait state={active ? 'working' : 'idle'} size={size} />
        </div>
      )}
    </div>
  );
}
