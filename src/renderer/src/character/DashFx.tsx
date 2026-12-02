import type { CSSProperties } from 'react';
import { Portrait } from '../Portrait';
import type { ArtMap } from './art-map';

export interface Dash {
  side: 'left' | 'right';
  offsetX: number;
  targetX: number;
  width: number;
}

// Streak bars: vertical position within the figure (%), thickness (px), colour (pink main / blue alt / pale), start delay (ms).
const STREAKS: Array<[number, number, 'main' | 'alt' | 'pale', number]> = [
  [18, 3, 'main', 0], [27, 8, 'main', 25], [36, 4, 'alt', 55], [45, 12, 'main', 10],
  [52, 3, 'pale', 70], [60, 6, 'main', 35], [71, 4, 'main', 85], [83, 7, 'main', 45], [64, 2, 'alt', 100],
];

/**
 * The double-click dash, after the reference clip: Somi smears sideways into
 * speed streaks in Somi's colours (pink, a little blue) that shoot across the stretched window to
 * the landing spot at the screen edge. Main plays it for DASH_MS, then Compact.
 */
export function DashFx({ dash, art }: { dash: Dash; art: ArtMap }) {
  const url = art['capri-cutout'];
  // Figure centre and landing centre inside the span window.
  const from = dash.offsetX + 130;
  const to = dash.targetX + 60;
  const left = Math.min(from, to);
  const vars = { '--fig-x': `${dash.offsetX}px`, '--streak-left': `${left}px`, '--streak-width': `${Math.abs(to - from)}px` } as CSSProperties;
  return (
    <div className={`dash dash-${dash.side}`} style={vars} data-testid="dash">
      <div className="dash-figure">{url ? <img src={url} alt="" draggable={false} /> : <Portrait state="working" size={150} />}</div>
      <div className="dash-streaks">
        {STREAKS.map(([top, h, color, delay], i) => (
          <i key={i} className={`streak-${color}`} style={{ top: `${top}%`, height: h, animationDelay: `${delay}ms` }} />
        ))}
      </div>
    </div>
  );
}
