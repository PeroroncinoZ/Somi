import { useEffect, useRef, useState } from 'react';
import type { RuntimeSnapshot } from '../../shared/schemas';
import { buildTimeline } from '../../shared/chat-timeline';
import { HeadsUpBubble } from './SpeechBubble';

const SUGGESTIONS = ['Show a demo exam task', 'Help', 'Open example.com'];

export function ChatView({ snapshot }: { snapshot: RuntimeSnapshot | null }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const messages = snapshot?.messages ?? [];
  const bubbles = snapshot?.preferences.chatStyle === 'bubbles';
  const timeline = buildTimeline(messages, snapshot?.tasks ?? [], sending, snapshot?.headsUps ?? []);

  useEffect(() => {
    // Block body on purpose: newer Chromium returns a Promise from
    // scrollIntoView, which React would mistake for a cleanup function.
    void endRef.current?.scrollIntoView({ block: 'end' });
  }, [timeline.length]);

  async function send(value: string) {
    const trimmed = value.trim();
    if (!trimmed || sending) return;
    // Clear the composer at once, like a messaging app; the runtime shows the
    // sent message right away. On failure, give the text back unless the user
    // has already started typing something new.
    setText('');
    setSending(true);
    setError(null);
    const res = await window.somi.sendChat(trimmed);
    setSending(false);
    if (!res.ok) {
      setError(res.error);
      setText((current) => (current === '' ? value : current));
    }
  }

  return (
    <div className="chat">
      <div className="messages" data-testid="messages">
        {messages.length === 0 && (
          <div className="empty">
            <p>Hi, I'm Somi. In demo mode I run simulated workflows with fixture data.</p>
            <div className="chips">
              {SUGGESTIONS.map((s) => (
                <button key={s} className="chip" onClick={() => void send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {timeline.map((item) => {
          if (item.kind === 'heads-up') {
            return (
              <div key={item.key} className="msg msg-somi msg-sb" data-testid="msg-heads-up">
                <HeadsUpBubble item={item} compact={false} />
              </div>
            );
          }
          if (item.kind === 'thinking') {
            return (
              <div key={item.key} className="msg msg-somi" data-testid="msg-thinking">
                <div className="bubble working-bubble">
                  <span className="working-dot" aria-hidden="true" />
                  <span className="working-status">Thinking…</span>
                </div>
              </div>
            );
          }
          if (item.kind === 'working') {
            return (
              <div key={item.key} className="msg msg-somi" data-testid="msg-working" aria-live="polite">
                <div className={`bubble working-bubble${item.needsYou ? ' needs-you' : ''}`}>
                  <span className="working-dot" aria-hidden="true" />
                  <span className="working-status">{item.status}</span>
                  <span className="working-detail">{item.detail}</span>
                </div>
                {item.needsYou && (
                  <button className="link small" onClick={() => void window.somi.openTask(item.taskId)}>
                    Review in Tasks →
                  </button>
                )}
              </div>
            );
          }
          return (
            <div key={item.key} className={`msg msg-${item.role}`} data-testid={`msg-${item.role}`}>
              <div className="bubble">{item.text}</div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      {error && <div className="alert error">{error}</div>}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <button
          type="button"
          className={`icon-btn bubble-toggle ${bubbles ? 'on' : ''}`}
          aria-pressed={bubbles}
          data-testid="bubble-toggle"
          title={bubbles ? 'Speech bubbles are on: Somi answers beside the character. Click to chat here instead.' : 'Chat in speech bubbles beside Somi'}
          aria-label="Speech bubbles"
          onClick={() => {
            const next = bubbles ? 'window' : 'bubbles';
            void window.somi.updatePreferences({ chatStyle: next }).then(() => {
              if (next === 'bubbles') void window.somi.composeBubble(true);
            });
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
            <path d="M4 5h16v10H10l-5 4v-4H4z" />
          </svg>
        </button>
        <button type="button" className="icon-btn" disabled title="Voice input is unavailable until milestone M6." aria-label="Voice input (unavailable until M6)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          </svg>
        </button>
        <textarea
          data-testid="chat-input"
          value={text}
          placeholder="Message Somi…"
          rows={1}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send(text);
            }
          }}
        />
        <button type="submit" className="send" disabled={sending || !text.trim()} data-testid="chat-send">
          Send
        </button>
      </form>
    </div>
  );
}
