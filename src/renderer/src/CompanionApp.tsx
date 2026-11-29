import { Portrait } from './Portrait';
import { useAppState } from './useAppState';

const LABEL: Record<string, string> = {
  idle: 'Idle',
  planning: 'Planning',
  working: 'Working',
  waiting: 'Waiting',
  'needs-input': 'Needs you',
  error: 'Problem',
  listening: 'Listening',
  speaking: 'Speaking',
};

export function CompanionApp() {
  const state = useAppState();
  const character = state?.snapshot?.characterState ?? 'idle';
  const compact = state?.snapshot?.preferences.displayMode === 'compact';
  return (
    <div className={`companion ${compact ? 'compact' : ''}`}>
      <div className="drag-handle" title="Drag to move" />
      <button className="portrait-button" onClick={() => void window.somi.openChat()} title="Open Somi chat">
        <Portrait state={character} size={compact ? 80 : 168} />
      </button>
      {!compact && (
        <div className="companion-label">
          <span className={`dot dot-${character}`} />
          {state?.shell.runtimeAvailable === false ? 'Runtime offline' : LABEL[character]}
          {state?.snapshot?.mode === 'demo' && <span className="demo-chip">DEMO</span>}
        </div>
      )}
    </div>
  );
}
