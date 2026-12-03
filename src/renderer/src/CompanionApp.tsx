import { useCallback, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { activeConstructs, deriveExpression } from '../../shared/expression';
import { voiceCharacterState } from '../../shared/voice';
import { ART } from './character/art';
import { greetingFrames } from './character/art-map';
import { isPointerNear } from './character/idle';
import { Character } from './character/Character';
import { DashFx } from './character/DashFx';
import { FaceCard } from './character/FaceCard';
import { Peek } from './character/Peek';
import { useDragMove } from './character/useDragMove';
import { useReducedMotion } from './character/useReducedMotion';
import { useAppState } from './useAppState';
import { useVoiceInput } from './voice';
import { useWakeListener } from './wake';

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

const FRAME_MS = 150;

export function CompanionApp() {
  const state = useAppState();
  const snap = state?.snapshot ?? null;
  const prefs = snap?.preferences;
  const reduced = useReducedMotion(prefs?.reduceMotion);
  // Voice (M6): listening/speaking come from main's real voice phase, never a decorative loop.
  const voicePhase = state?.shell.voice.phase;
  // "Hey Somi" (D-068): this window holds the wake-word microphone while main says so, and records
  // the utterance after the wake word; the transcript goes through the same chat:send as typing.
  useWakeListener();
  const sendSpoken = useCallback((text: string) => void window.somi.sendChat(text), []);
  useVoiceInput(sendSpoken);
  const wakeOpen = state?.shell.wake?.micOpen ?? false;
  const character = voiceCharacterState(snap?.characterState ?? 'idle', voicePhase);
  const style = prefs?.companionStyle ?? 'character';
  const tasks = useMemo(() => snap?.tasks ?? [], [snap]);
  const expression = deriveExpression({ characterState: character, tasks, unseenDone: state?.shell.unseenDone ?? [] });
  const constructs = activeConstructs(tasks);
  const peekSide = state?.shell.companion.peekSide ?? null;
  const tucked = state?.shell.companion.tucked ?? false;
  const done = character === 'idle' && expression === 'smug';
  const greeting = useGreeting(snap !== null, reduced || peekSide !== null);
  const offline = state?.shell.runtimeAvailable === false;
  const label = offline ? 'Runtime offline' : done ? 'Done' : LABEL[character];

  const near = usePointerNear();
  const [leap, setLeap] = useState<'left' | 'right' | null>(null);

  const bubbleChat = prefs?.chatStyle === 'bubbles';
  // Click: open the chat window, or in bubble chat the type-here bubble beside Somi.
  const onClick = () => void (tucked ? window.somi.untuck() : bubbleChat ? window.somi.composeBubble(true) : window.somi.openChat());
  // Double-click: wind up, then dash to the nearest screen edge and peek (Compact).
  const onDouble = () => {
    if (leap) return;
    if (reduced) return void window.somi.jumpToEdge(false);
    setLeap(nearestSideOfWindow());
    // A snappy two-frame wind-up first, then main stretches the window and the streaks fly.
    setTimeout(() => void window.somi.jumpToEdge(true).finally(() => setLeap(null)), 160);
  };
  const dash = state?.shell.companion.dash ?? null;
  // Double-click the peek: jump back out (or come back when tucked).
  const onPeekDouble = () => void (tucked ? window.somi.untuck() : window.somi.setDisplayMode('companion'));
  const title = tucked
    ? 'Somi tucked away while you work — click to bring it back, drag to move'
    : `Click to ${bubbleChat ? 'talk to Somi' : 'open chat'} · double-click to send to the screen edge · drag to move`;
  const peekTitle = tucked ? title : `Click to ${bubbleChat ? 'talk to Somi' : 'open chat'} · double-click to jump back out · drag to move`;
  const boxDrag = useDragMove(onClick, onDouble);

  if (dash) return <DashFx dash={dash} art={ART} />;

  if (peekSide) {
    return <Peek art={ART} side={peekSide} state={character} done={done} reduced={reduced} onClick={onClick} onDouble={onPeekDouble} title={`${label}. ${peekTitle}`} />;
  }

  return (
    <div className={`companion style-${style} ${near && !leap ? 'near' : ''} ${leap ? `leap leap-${leap}` : ''}`}>
      {greeting ? (
        <img className={`greeting greeting-${style}`} src={greeting} alt="Somi says hi" data-testid="greeting" draggable={false} />
      ) : style === 'box' ? (
        <button className="portrait-button" title={title} {...boxDrag}>
          <FaceCard art={ART} expression={expression} characterState={character} constructs={constructs} size={168} />
        </button>
      ) : (
        <Character art={ART} state={character} expression={expression} constructs={constructs} reduced={reduced} onClick={onClick} onDouble={onDouble} title={title} />
      )}
      <div className={`companion-label label-${character}`} data-testid="companion-label">
        <span className={`dot dot-${character}`} />
        {label}
        {snap?.mode === 'demo' && <span className="demo-chip">DEMO</span>}
      </div>
      {voicePhase === 'listening' || voicePhase === 'arming' ? (
        <div className="companion-mic" role="status" aria-label="Somi is listening" data-testid="companion-mic">
          <span className="rec-dot" aria-hidden="true" /> Mic on
        </div>
      ) : (
        wakeOpen && (
          <div className="companion-mic wake" role="status" aria-label="Microphone open for Hey Somi" title="The microphone is open for “Hey Somi” (heard on this Mac only)" data-testid="companion-wake">
            <span className="wake-dot" aria-hidden="true" /> Hey Somi
          </div>
        )
      )}
    </div>
  );
}

const Pointer = z.object({ dx: z.number().finite(), dy: z.number().finite() });

/** True while the pointer is near the companion (the status label shows only then). */
function usePointerNear(): boolean {
  const [near, setNear] = useState(false);
  useEffect(
    () =>
      window.somi.onPointer((raw) => {
        const p = Pointer.safeParse(raw);
        if (p.success) setNear(isPointerNear(p.data.dx, p.data.dy, window.innerWidth, window.innerHeight));
      }),
    [],
  );
  return near;
}

/** Which screen edge is closer, for the leap's lean (main computes the real target). */
function nearestSideOfWindow(): 'left' | 'right' {
  const s = window.screen as Screen & { availLeft?: number };
  const left = s.availLeft ?? 0;
  return window.screenX + window.innerWidth / 2 - left < s.availWidth / 2 ? 'left' : 'right';
}

/** Plays the launch greeting once, after state loads (so the Reduce Motion setting is known). */
function useGreeting(ready: boolean, disabled: boolean): string | null {
  const [frames, setFrames] = useState<string[] | null>(null);
  const [i, setI] = useState(0);
  // Decide once, on the first render with state (setState during render is React's derived-state pattern).
  if (ready && frames === null) setFrames(disabled ? [] : greetingFrames(ART, false));
  const list = frames ?? [];
  const active = !disabled && i < list.length;
  useEffect(() => {
    if (!active) return;
    // Hold the last frame a little longer before settling into the live pose.
    const id = setTimeout(() => setI((n) => n + 1), i === list.length - 1 ? 700 : FRAME_MS);
    return () => clearTimeout(id);
  }, [active, i, list.length]);
  return active ? (list[i] ?? null) : null;
}
