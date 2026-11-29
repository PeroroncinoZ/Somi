import { useEffect, useRef, useState } from 'react';
import type { RuntimeSnapshot } from '../../shared/schemas';

const SUGGESTIONS = ['Show a demo exam task', 'Help', 'Open example.com'];

export function ChatView({ snapshot, onOpenTasks }: { snapshot: RuntimeSnapshot | null; onOpenTasks: () => void }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const messages = snapshot?.messages ?? [];

  useEffect(() => {
    // Block body on purpose: newer Chromium returns a Promise from
    // scrollIntoView, which React would mistake for a cleanup function.
    void endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  async function send(value: string) {
    const trimmed = value.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    const res = await window.somi.sendChat(trimmed);
    setSending(false);
    if (res.ok) setText('');
    else setError(res.error);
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
        {messages.map((m) => (
          <div key={m.id} className={`msg msg-${m.role}`} data-testid={`msg-${m.role}`}>
            <div className="bubble">{m.content}</div>
            {m.taskId && m.role === 'somi' && (
              <button className="link small" onClick={onOpenTasks}>
                View task →
              </button>
            )}
          </div>
        ))}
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
