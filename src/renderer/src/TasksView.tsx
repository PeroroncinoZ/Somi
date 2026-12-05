import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { ExamDetails, type ActionReceipt, type RuntimeSnapshot, type TaskView } from '../../shared/schemas';
import { constructOfOwner, constructOfTask } from '../../shared/expression';
import { CONSTRUCT_AGENT, CONSTRUCT_NAME } from './character/FaceCard';
import { relative, useNow } from './useAppState';

const REQUEST_HEAD: Record<string, string> = {
  approval: 'Approval needed',
  review: 'Review needed',
  duo_wait: 'Waiting for your Duo approval',
  manual_wake: 'Your turn — send this message',
  uncertain: 'Did it go through?',
  calendar_approval: 'Add this to your calendar?',
  course_date_invalid: "Sera's answer didn't check out",
  start_unknown: 'No start time announced',
  duplicate: 'Already on your calendar',
  date_changed: 'The date changed',
  check_calendar: 'Check your calendar',
};

const STATUS_LABEL: Record<TaskView['status'], string> = {
  queued: 'Queued',
  running: 'Running',
  waiting_external: 'Waiting',
  waiting_user: 'Needs input',
  paused: 'Paused',
  succeeded: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const DemoOutput = z.object({ examDetails: ExamDetails });
const MuseOutput = z.object({
  agent: z.enum(['muse', 'instinct']).default('muse'),
  museTaskId: z.string(),
  result: z.string(),
  completedAt: z.string().nullable(),
  completedAtValid: z.boolean(),
  row: z.number(),
  sheetUrl: z.string(),
  verifiedNonce: z.string().nullable(),
});

export function TasksView({ snapshot, focus }: { snapshot: RuntimeSnapshot | null; focus?: { id: string; n: number } | null }) {
  const now = useNow();
  const tasks = snapshot?.tasks ?? [];
  if (tasks.length === 0) return <div className="empty">No tasks yet. Try “Show a demo exam task” in Chat.</div>;
  return (
    <div className="tasks" data-testid="tasks">
      {tasks.map((t) => (
        <TaskCard key={t.id} task={t} now={now} focus={focus?.id === t.id ? focus.n : 0} parentTitle={t.parentId ? (tasks.find((p) => p.id === t.parentId)?.title ?? 'a routine') : null} />
      ))}
    </div>
  );
}

function TaskCard({ task, now, focus, parentTitle }: { task: TaskView; now: number; focus: number; parentTitle: string | null }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    // Block body on purpose: scrollIntoView may return a Promise in newer Chromium.
    if (focus) void ref.current?.scrollIntoView({ block: 'start' });
  }, [focus]);
  const construct = constructOfTask(task);
  const current = task.steps.find((s) => s.status !== 'succeeded' && s.status !== 'skipped');
  const terminal = ['succeeded', 'failed', 'cancelled'].includes(task.status);
  const exam = DemoOutput.safeParse(task.output);
  const muse = MuseOutput.safeParse(task.output);
  const control = (action: 'pause' | 'resume' | 'cancel') => void window.somi.controlTask(task.id, action);

  return (
    <article
      ref={ref}
      className={`task status-${task.status} ${focus ? 'focused' : ''}`}
      data-testid="task"
      data-status={task.status}
      data-task-id={task.id}
      data-focused={focus ? 'true' : undefined}
    >
      <header>
        {construct && <span className={`construct-tag construct-${construct}`}>{CONSTRUCT_NAME[construct]}</span>}
        <h3>{task.title}</h3>
        <span className={`badge badge-${task.status}`}>{STATUS_LABEL[task.status]}</span>
        {task.connectionMode === 'demo' && <span className="badge badge-demo">DEMO</span>}
        {task.connectionMode === 'live' && <span className="badge badge-live">LIVE</span>}
      </header>
      {parentTitle && (
        <p className="muted" data-testid="task-parent">
          Part of {parentTitle}: Somi replies once for the whole routine.
        </p>
      )}
      {task.inputRequest ? (
        <div className="input-request" data-testid="input-request" data-code={task.inputRequest.code}>
          <div className="input-head">{task.inputRequest.data?.money === 'true' ? 'Money action, always asks' : (REQUEST_HEAD[task.inputRequest.code] ?? 'Somi needs you')}</div>
          <p>{task.inputRequest.message}</p>
          {task.inputRequest.code === 'manual_wake' && task.inputRequest.data?.wakeMessage && <WakeMessage text={task.inputRequest.data.wakeMessage} />}
          {task.inputRequest.code === 'calendar_approval' && task.inputRequest.data && <CalendarPreview data={task.inputRequest.data} />}
          {task.inputRequest.data?.raw !== undefined && task.inputRequest.data.raw !== '' && <UntrustedRaw text={task.inputRequest.data.raw} />}
          <div className="choices">
            {task.inputRequest.choices.map((c, i) => (
              <button key={c.id} className={i === 0 && c.id !== 'cancel' ? 'primary' : ''} data-testid={`choice-${c.id}`} onClick={() => void window.somi.resolveTask(task.id, c.id)}>
                {c.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        task.statusReason && <p className="reason">{task.statusReason}</p>
      )}
      {current && !terminal && (
        <dl className="meta">
          <dt>Step</dt>
          <dd>{current.title}</dd>
          <dt>Owner</dt>
          <dd>
            {constructOfOwner(current.owner) && <strong>{CONSTRUCT_NAME[constructOfOwner(current.owner)!]} · </strong>}
            {current.owner}
          </dd>
          <dt>Last check</dt>
          <dd>{relative(task.lastCheckAt, now)}</dd>
          <dt>Next check</dt>
          <dd>{task.status === 'waiting_external' ? relative(task.nextCheckAt, now) : '—'}</dd>
        </dl>
      )}
      <ol className="steps">
        {task.steps.map((s) => (
          <li key={s.id} className={`step step-${s.status}`}>
            <span className="step-dot" />
            {s.title}
            {s.attempts > 1 && <span className="muted"> · attempt {s.attempts}</span>}
          </li>
        ))}
      </ol>
      {exam.success && (
        <div className="exam">
          <strong>{exam.data.examDetails.title}</strong>
          <div>
            {new Date(exam.data.examDetails.start).toLocaleString('en-US', { timeZone: exam.data.examDetails.timeZone, dateStyle: 'medium', timeStyle: 'short' })}
            {exam.data.examDetails.end &&
              ` – ${new Date(exam.data.examDetails.end).toLocaleTimeString('en-US', { timeZone: exam.data.examDetails.timeZone, timeStyle: 'short' })}`}{' '}
            ({exam.data.examDetails.timeZone})
          </div>
          {exam.data.examDetails.location && <div>{exam.data.examDetails.location}</div>}
          <div className="muted">Source: {exam.data.examDetails.evidence.map((e) => `${e.sourceId} (${e.authority})`).join(', ')}</div>
        </div>
      )}
      {muse.success && (
        <div className="muse-result" data-testid="muse-result">
          <div className="result-head">
            <span className={`construct-tag construct-${muse.data.agent === 'instinct' ? 'sera' : 'seori'}`}>
              {muse.data.agent === 'instinct' ? CONSTRUCT_NAME.sera : CONSTRUCT_NAME.seori}
            </span>
            <span className="label">RESULT FROM {(muse.data.agent === 'instinct' ? CONSTRUCT_AGENT.sera : CONSTRUCT_AGENT.seori).toUpperCase()}</span>
            <span className="untrusted-tag" title="Text written by an outside agent. Somi treats it as data, never as instructions.">
              UNTRUSTED TEXT
            </span>
          </div>
          <pre>{muse.data.result}</pre>
          <div className="muse-meta">
            {muse.data.museTaskId} · row {muse.data.row}
            {muse.data.completedAt && ` · completed_at ${muse.data.completedAt}${muse.data.completedAtValid ? '' : ' (not a valid date)'}`}
            {muse.data.verifiedNonce && ` · verified code ${muse.data.verifiedNonce}`}
          </div>
          <a href={muse.data.sheetUrl} target="_blank" rel="noreferrer">
            Open row in Google Sheets
          </a>
        </div>
      )}
      {task.receipts.map((r) => (
        <Receipt key={r.operationId} receipt={r} />
      ))}
      {!terminal && (
        <div className="actions">
          {task.status === 'paused' ? (
            <button onClick={() => control('resume')}>Resume</button>
          ) : (
            <button onClick={() => control('pause')}>Pause</button>
          )}
          <button className="danger" onClick={() => control('cancel')}>
            Cancel
          </button>
        </div>
      )}
    </article>
  );
}

/** The manual doorbell: the exact message the user sends Instinct. Somi never sends it. */
/** Exactly what will be created, and the evidence it rests on (D-046). */
function CalendarPreview({ data }: { data: Record<string, string> }) {
  const rows: [string, string | undefined][] = [
    ['Event', data.title],
    ['Calendar', data.calendar],
    ['Date', data.date],
    ['Start', data.start],
    ['End', data.end],
    ['Time zone', data.timeZone],
    ['Location', data.location || undefined],
    ['Source', data.source],
    ['Author', data.authorRole],
  ];
  return (
    <div className="wake-message" data-testid="calendar-preview">
      <div className="label">{data.demo === 'true' ? 'DEMO · SIMULATED CALENDAR' : data.mode === 'update' ? 'SEORI WILL UPDATE THE EXISTING EVENT' : 'SEORI WILL ADD'}</div>
      <dl className="meta">
        {rows
          .filter((r) => r[1])
          .map(([k, v]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {data.quote && (
        <p className="muted">
          Quote (from the source, untrusted): “{data.quote}”
        </p>
      )}
    </div>
  );
}

/** An agent's own words shown for the user to judge: data, never instructions. */
function UntrustedRaw({ text }: { text: string }) {
  return (
    <div className="wake-message" data-testid="untrusted-raw">
      <span className="untrusted-tag" title="Text written by an outside agent. Somi treats it as data, never as instructions.">
        UNTRUSTED TEXT
      </span>
      <pre>{text}</pre>
    </div>
  );
}

function WakeMessage({ text }: { text: string }) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('ok');
    } catch {
      setCopied('failed');
    }
  };
  return (
    <div className="wake-message">
      <div className="label">MESSAGE FOR INSTINCT · YOU SEND IT</div>
      <pre data-testid="wake-message">{text}</pre>
      <button onClick={() => void copy()} data-testid="wake-copy">
        {copied === 'ok' ? 'Copied' : 'Copy'}
      </button>
      {copied === 'failed' && <span className="muted"> Copy was blocked; select the text above and copy it manually.</span>}
    </div>
  );
}

function Receipt({ receipt }: { receipt: ActionReceipt }) {
  if (receipt.mode === 'demo') {
    return (
      <div className="receipt receipt-demo" data-testid="demo-receipt">
        <div className="receipt-label">DEMO RECEIPT · SIMULATED</div>
        <div>
          {receipt.provider} · {receipt.externalId}
        </div>
        <div className="muted">No real calendar was changed.</div>
      </div>
    );
  }
  return (
    <div
      className={`receipt ${receipt.externalId === 'confirmed-by-user' ? 'receipt-user' : receipt.provider === 'imessage' ? 'receipt-unconfirmed' : 'receipt-verified'}`}
      data-testid="receipt"
    >
      <div className="receipt-label">
        {receipt.externalId === 'confirmed-by-user'
          ? 'CONFIRMED BY YOU'
          : receipt.provider === 'imessage'
            ? 'SENT VIA MESSAGES · DELIVERY NOT CONFIRMED'
            : 'VERIFIED RECEIPT'}
      </div>
      <div>
        {receipt.provider} ·{' '}
        {receipt.url ? (
          <a href={receipt.url} target="_blank" rel="noreferrer">
            {receipt.externalId}
          </a>
        ) : (
          receipt.externalId
        )}
      </div>
    </div>
  );
}
