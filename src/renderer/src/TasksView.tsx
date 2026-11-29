import { z } from 'zod';
import { ExamDetails, type ActionReceipt, type RuntimeSnapshot, type TaskView } from '../../shared/schemas';
import { relative, useNow } from './useAppState';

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

export function TasksView({ snapshot }: { snapshot: RuntimeSnapshot | null }) {
  const now = useNow();
  const tasks = snapshot?.tasks ?? [];
  if (tasks.length === 0) return <div className="empty">No tasks yet. Try “Show a demo exam task” in Chat.</div>;
  return (
    <div className="tasks" data-testid="tasks">
      {tasks.map((t) => (
        <TaskCard key={t.id} task={t} now={now} />
      ))}
    </div>
  );
}

function TaskCard({ task, now }: { task: TaskView; now: number }) {
  const current = task.steps.find((s) => s.status !== 'succeeded' && s.status !== 'skipped');
  const terminal = ['succeeded', 'failed', 'cancelled'].includes(task.status);
  const exam = DemoOutput.safeParse(task.output);
  const control = (action: 'pause' | 'resume' | 'cancel') => void window.somi.controlTask(task.id, action);

  return (
    <article className={`task status-${task.status}`} data-testid="task" data-status={task.status}>
      <header>
        <h3>{task.title}</h3>
        <span className={`badge badge-${task.status}`}>{STATUS_LABEL[task.status]}</span>
        {task.connectionMode === 'demo' && <span className="badge badge-demo">DEMO</span>}
      </header>
      {task.statusReason && <p className="reason">{task.statusReason}</p>}
      {current && !terminal && (
        <dl className="meta">
          <dt>Step</dt>
          <dd>{current.title}</dd>
          <dt>Owner</dt>
          <dd>{current.owner}</dd>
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
    <div className="receipt">
      <div className="receipt-label">Receipt</div>
      <div>
        {receipt.provider} · {receipt.url ? <a href={receipt.url}>{receipt.externalId}</a> : receipt.externalId}
      </div>
    </div>
  );
}
