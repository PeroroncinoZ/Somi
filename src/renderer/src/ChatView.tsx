import { useEffect, useRef, useState } from 'react';
import type { RuntimeSnapshot } from '../../shared/schemas';
import { buildTimeline } from '../../shared/chat-timeline';

const SUGGESTIONS = ['Show a demo exam task', 'Help', 'Open example.com'];

export function ChatView({ snapshot }: { snapshot: RuntimeSnapshot | null }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const messages = snapshot?.messages ?? [];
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
              <div key={item.key} className="msg msg-somi" data-testid="msg-heads-up">
                <div className="bubble heads-up-bubble">
                  <div className="heads-up-label">
                    {item.demo ? 'DEMO · ' : ''}SERA HEADS-UP · UNTRUSTED TEXT
                  </div>
                  {item.title && <div className="heads-up-title">{item.title}</div>}
                  {item.details && <div className="heads-up-details">{item.details}</div>}
                  {item.hiddenNote && <div className="muted">{item.hiddenNote}</div>}
                  {item.source && (
                    <a href={item.source} target="_blank" rel="noreferrer" className="heads-up-source">
                      {item.source}
                    </a>
                  )}
                  {item.time && <div className="muted">{item.time}</div>}
                </div>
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
