import { useCallback, useEffect, useRef, useState } from 'react';
import { pickBubbles, type BubbleItem } from '../../shared/bubbles';
import { buildTimeline } from '../../shared/chat-timeline';
import { HeadsUpBubble, SpeechBubble, type Tail } from './SpeechBubble';
import { useAppState, useNow } from './useAppState';
import { MicButton, VoiceStatus, useVoiceInput } from './voice';

const LONG_REPLY = 320;

/**
 * Speech-bubble chat beside the companion (D-053). The window sizes itself
 * to its bubbles: main shows it (without focus) only while there is
 * something to show, and focuses it only when you open the type-here bubble
 * (click Somi or press the shortcut).
 */
export function BubbleApp() {
  const app = useAppState();
  const snap = app?.snapshot ?? null;
  const bubbleMode = snap?.preferences.chatStyle === 'bubbles';
  const composing = bubbleMode && (app?.shell.bubble.composing ?? false);
  const side = app?.shell.bubble.side ?? 'left';
  const headsUp = bubbleMode ? (app?.shell.callout?.headsUp ?? null) : null;
  const nag = bubbleMode ? (app?.shell.callout?.nag ?? null) : null;
  const now = useNow(1000); // display clock: lets a reply bubble expire

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const dismiss = (key: string) => setDismissed((d) => new Set([...d, key]));

  const thinking = sending || snap?.characterState === 'planning';
  const timeline = buildTimeline(snap?.messages ?? [], snap?.tasks ?? [], thinking);
  const items = bubbleMode ? pickBubbles(timeline, { now, composing, dismissed }) : [];
  const tail: Tail = side === 'left' ? 'down-right' : 'down-left';
  const any = items.length > 0 || headsUp !== null || nag !== null || composing;

  // Report the height the bubbles need; 0 lets main hide the window.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const report = () => void window.somi.bubbleLayout(Math.ceil(el.getBoundingClientRect().height));
    const ro = new ResizeObserver(report);
    ro.observe(el);
    report();
    return () => ro.disconnect();
  }, []);

  // Focus the input when the type-here bubble opens; close it when focus leaves.
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (composing) inputRef.current?.focus();
  }, [composing]);
  useEffect(() => {
    if (!composing) return;
    const onBlur = () => void window.somi.composeBubble(false);
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [composing]);

  // Voice (M6): the transcript shows in the input, then goes through the same send() as typing.
  const sendRef = useRef<(v?: string) => Promise<void>>(async () => {});
  const onTranscript = useCallback((t: string) => {
    setText(t);
    void sendRef.current(t);
  }, []);
  const voice = useVoiceInput(onTranscript);
  const voiceActive = voice.recording || voice.busy || (app?.shell.voice.phase ?? 'idle') !== 'idle';

  async function send(value: string = text) {
    const trimmed = value.trim();
    if (!trimmed || sending) return;
    setText('');
    setSending(true);
    setError(null);
    const res = await window.somi.sendChat(trimmed);
    setSending(false);
    if (!res.ok) {
      setError(res.error);
      setText((current) => (current === '' ? trimmed : current));
    }
  }

  useEffect(() => {
    sendRef.current = send;
  });

  return (
    <div ref={rootRef} className="bubbles-root">
      {any && (
        <div className="bubbles" data-testid="bubbles" data-side={side}>
          {nag && (
            <SpeechBubble speaker="somi" tail={items.length === 0 ? tail : 'none'} onClose={() => void window.somi.dismissCallout(null)} testId="focus-nag">
              <div className="sb-text reply focus-nag-text">{nag.text}</div>
            </SpeechBubble>
          )}
          {headsUp && <HeadsUpBubble item={headsUp} compact onClose={() => void window.somi.dismissCallout(null)} testId="bubble-heads-up" />}
          {items.map((item, i) => (
            <SomiBubble key={item.key} item={item} tail={i === items.length - 1 ? tail : 'none'} onDismiss={() => dismiss(item.key)} />
          ))}
          {(composing || voiceActive) && <VoiceStatus app={app} input={voice} compact />}
          {composing && (
            <form
              className="sb-compose"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <input
                ref={inputRef}
                data-testid="bubble-input"
                value={text}
                maxLength={4000}
                placeholder="Message Somi…"
                aria-label="Message Somi"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') void window.somi.composeBubble(false);
                }}
              />
              <MicButton voice={app?.shell.voice} input={voice} className="sb-mic" />
              <button type="submit" className="sb-send" disabled={!text.trim() || sending} aria-label="Send" title="Send (Return)">
                ↵
              </button>
              <button type="button" className="sb-expand" onClick={() => void window.somi.openChat()} aria-label="Open the full chat" title="Open the full chat">
                ⤢
              </button>
            </form>
          )}
          {composing && error && <div className="sb-error">{error}</div>}
        </div>
      )}
    </div>
  );
}

function SomiBubble({ item, tail, onDismiss }: { item: BubbleItem; tail: Tail; onDismiss: () => void }) {
  if (item.kind === 'message') {
    const long = item.text.length > LONG_REPLY;
    return (
      <SpeechBubble speaker="somi" tail={tail} onClose={onDismiss} testId="bubble-reply">
        <div className={`sb-text reply ${long ? 'long' : ''}`}>{item.text}</div>
        {long && (
          <div className="sb-foot">
            <button className="sb-link" onClick={() => void window.somi.openChat()}>
              Read it all in chat ›
            </button>
          </div>
        )}
      </SpeechBubble>
    );
  }
  if (item.kind === 'thinking') {
    return (
      <SpeechBubble speaker="somi" tail={tail} testId="bubble-thinking" live>
        <div className="sb-live">
          <span className="working-dot" aria-hidden="true" />
          <span className="sb-status">Thinking…</span>
        </div>
      </SpeechBubble>
    );
  }
  return (
    <SpeechBubble speaker="somi" tail={tail} testId="bubble-working" live>
      <div className={`sb-live ${item.needsYou ? 'needs-you' : ''}`}>
        <span className="working-dot" aria-hidden="true" />
        <span className="sb-status">{item.status}</span>
        <span className="sb-detail">{item.detail}</span>
      </div>
      {item.needsYou && (
        <div className="sb-foot">
          <button className="sb-link" onClick={() => void window.somi.openTask(item.taskId)}>
            Review in Tasks ›
          </button>
        </div>
      )}
    </SpeechBubble>
  );
}
