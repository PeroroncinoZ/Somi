/**
 * Task runtime engine. Owns all database mutations, task transitions, step
 * execution, the effect journal and scheduling. Ordinary code does the
 * waiting and retrying; no model polling loops (AGENTS.md).
 */
import { z } from 'zod';
import type { Db } from '../storage/database';
import { transaction } from '../storage/database';
import { AdapterRegistry } from '../adapters/registry';
import type { CapabilityAdapter } from '../adapters/types';
import { DEFAULT_PACING, planDemoRequest, type DemoPacing } from '../agents/demo-planner';
import { WORKERS, type WorkerId } from '../agents/workers';
import { deriveCharacterState } from '../shared/character';
import { DesktopRequest, type DesktopResult } from '../shared/desktop';
import {
  ActionReceipt,
  AgentJob,
  AgentResult,
  ExamDetails,
  PreferencesPatch,
  type ConnectionInfo,
  type Preferences,
  type RuntimeSnapshot,
  type TaskStatus,
} from '../shared/schemas';
import type { Clock } from './clock';
import { digest, idempotencyKey, type IdGenerator } from './ids';
import { checkGrant } from './permissions';
import { Repository, type StepRow, type TaskRow } from './repository';
import { assertTransition } from './state-machine';

export interface DesktopBridge {
  execute(request: DesktopRequest): Promise<DesktopResult>;
}

export interface EngineOptions {
  db: Db;
  clock: Clock;
  ids: IdGenerator;
  adapters: CapabilityAdapter[];
  connections: ConnectionInfo[];
  desktop: DesktopBridge;
  pacing?: DemoPacing;
  /** When false, nothing runs until runDueWork() is called (tests). */
  autoSchedule?: boolean;
  maxAttempts?: number;
  onChange?: () => void;
}

export type ControlAction = 'pause' | 'resume' | 'cancel';

const MAX_TIMER_MS = 2 ** 31 - 1;

export class TaskEngine {
  readonly mode = 'demo' as const;
  private readonly repo: Repository;
  private readonly registry: AdapterRegistry;
  private readonly aborts = new Map<string, AbortController>();
  private planning = false;
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private pumping: Promise<void> | null = null;
  private pumpAgain = false;

  constructor(private readonly opts: EngineOptions) {
    this.repo = new Repository(opts.db);
    this.registry = new AdapterRegistry(opts.adapters);
    this.repo.ensureConversation(this.nowIso());
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /** Recovers interrupted work, then begins scheduling due steps. */
  start(): void {
    const now = this.nowIso();
    transaction(this.opts.db, () => {
      for (const stepId of this.repo.resetInterruptedSteps(now)) {
        const step = this.repo.getStep(stepId);
        this.repo.logActivity({ taskId: step?.task_id, stepId, kind: 'recovered', detail: 'Step interrupted by quit or crash; will resume.', now });
      }
    });
    this.running = true;
    this.kick();
  }

  /** Stops scheduling. In-flight steps finish recording; nothing new starts. */
  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.pumping;
  }

  private kick(): void {
    this.scheduleIn(0);
  }

  private scheduleIn(ms: number): void {
    if (!this.running || this.opts.autoSchedule === false) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.pump(), Math.min(Math.max(0, ms), MAX_TIMER_MS));
  }

  private async pump(): Promise<void> {
    if (this.pumping) {
      this.pumpAgain = true;
      return;
    }
    this.pumping = (async () => {
      do {
        this.pumpAgain = false;
        await this.runDueWork();
      } while (this.pumpAgain && this.running);
    })();
    try {
      await this.pumping;
    } finally {
      this.pumping = null;
    }
    const next = this.repo.nextDueAt();
    if (next !== null) this.scheduleIn(next === '' ? 0 : Date.parse(next) - this.opts.clock.now().getTime());
  }

  /** Executes every step due now, once. Returns how many ran. */
  async runDueWork(): Promise<number> {
    const due = this.repo.dueSteps(this.nowIso());
    for (const step of due) {
      if (!this.running && this.opts.autoSchedule !== false) break;
      await this.executeStep(step);
    }
    return due.length;
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  async handleChat(text: string): Promise<{ taskId: string | null }> {
    const now = this.nowIso();
    this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'user', content: text, taskId: null, now });
    this.planning = true;
    this.emit();
    let taskId: string | null = null;
    try {
      const plan = planDemoRequest(text, this.opts.clock.now(), this.opts.pacing ?? DEFAULT_PACING);
      if (plan.kind === 'reply') {
        this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content: plan.reply, taskId: null, now });
      } else {
        const id = this.opts.ids('task');
        taskId = id;
        const startMs = this.opts.clock.now().getTime();
        transaction(this.opts.db, () => {
          this.repo.insertTask({ id, kind: plan.taskKind, title: plan.title, request: text, mode: this.mode, now });
          plan.steps.forEach((s, idx) => {
            const known = (WORKERS[s.owner as WorkerId]?.capabilities as readonly string[] | undefined)?.includes(s.capability);
            if (!known) throw new Error(`Planner produced capability ${s.capability} outside worker ${s.owner}`);
            this.repo.insertStep({
              id: this.opts.ids('step'), taskId: id, idx, capability: s.capability, title: s.title,
              owner: WORKERS[s.owner].label, connectionId: s.connectionId, input: s.input,
              runAfter: idx === 0 ? new Date(startMs + s.delayMs).toISOString() : null, delayMs: s.delayMs, now,
            });
          });
          if (plan.grantScopes.length > 0) {
            this.repo.insertGrant({
              id: this.opts.ids('grant'), taskId: id, source: 'user_request', toolScope: plan.grantScopes,
              resourceScope: 'demo-calendar', now,
            });
          }
          this.repo.logActivity({ taskId: id, kind: 'created', detail: `Task created from chat (${plan.steps.length} steps).`, now });
          this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content: plan.reply, taskId: id, now });
        });
      }
    } finally {
      this.planning = false;
    }
    this.emit();
    this.kick();
    return { taskId };
  }

  control(taskId: string, action: ControlAction): void {
    const now = this.nowIso();
    const task = this.repo.getTask(taskId);
    if (!task) throw new Error('Unknown task');
    const target: TaskStatus = action === 'pause' ? 'paused' : action === 'resume' ? 'queued' : 'cancelled';
    if (action === 'resume' && task.status !== 'paused') throw new Error(`Cannot resume a ${task.status} task`);
    assertTransition(task.status, target);
    transaction(this.opts.db, () => {
      this.repo.updateTask(taskId, { status: target, status_reason: action === 'pause' ? 'Paused by you.' : action === 'cancel' ? 'Cancelled by you.' : null }, now);
      if (action === 'cancel') {
        this.repo.skipRemainingSteps(taskId, now);
        this.repo.closeWatches(taskId, 'cancelled', now);
      }
      this.repo.logActivity({ taskId, kind: action, detail: `${task.status} → ${target}`, now });
    });
    if (action === 'cancel') this.aborts.get(taskId)?.abort();
    this.emit();
    this.kick();
  }

  updatePreferences(patch: unknown): Preferences {
    const parsed = PreferencesPatch.parse(patch);
    const now = this.nowIso();
    transaction(this.opts.db, () => {
      for (const [k, v] of Object.entries(parsed)) this.repo.setPreference(k, v, now);
    });
    this.emit();
    return this.repo.getPreferences();
  }

  snapshot(): RuntimeSnapshot {
    const tasks = this.repo.listTasks();
    return {
      mode: this.mode,
      messages: this.repo.listMessages(),
      tasks,
      preferences: this.repo.getPreferences(),
      connections: this.opts.connections,
      characterState: deriveCharacterState(tasks, this.planning),
    };
  }

  /** Test/diagnostic access. */
  get repository(): Repository {
    return this.repo;
  }

  // -------------------------------------------------------------------------
  // Step execution
  // -------------------------------------------------------------------------

  private async executeStep(step: StepRow): Promise<void> {
    const now = this.nowIso();
    const task = this.repo.getTask(step.task_id);
    if (!task) return;
    const wasWaiting = step.status === 'waiting';
    transaction(this.opts.db, () => {
      this.repo.updateStep(step.id, { status: 'running', attempts: step.attempts + 1 }, now);
      this.repo.updateTask(task.id, { status: 'running', status_reason: null, ...(wasWaiting ? { last_check_at: now, next_check_at: null } : {}) }, now);
    });
    this.emit();

    const controller = new AbortController();
    this.aborts.set(task.id, controller);
    let result: AgentResult;
    try {
      const raw = await this.dispatch(task, { ...step, attempts: step.attempts + 1 }, controller.signal);
      const parsed = AgentResult.safeParse(raw);
      result = parsed.success
        ? parsed.data
        : { kind: 'failed', code: 'invalid_adapter_result', retryable: false, message: 'Adapter returned an invalid result.' };
    } catch (err) {
      result = { kind: 'failed', code: 'exception', retryable: true, message: sanitizeError(err) };
    } finally {
      this.aborts.delete(task.id);
    }
    this.applyResult(step.id, result);
    this.emit();
  }

  private upstreamOutputs(taskId: string, beforeIdx: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const s of this.repo.stepsFor(taskId)) {
      if (s.idx < beforeIdx && s.status === 'succeeded' && s.output_json) out[s.capability] = JSON.parse(s.output_json);
    }
    return out;
  }

  private async dispatch(task: TaskRow, step: StepRow, signal: AbortSignal): Promise<AgentResult> {
    const input = JSON.parse(step.input_json) as Record<string, unknown>;
    const upstream = this.upstreamOutputs(task.id, step.idx);

    switch (step.capability) {
      case 'calendar.preview_event': {
        const exam = ExamDetails.safeParse(upstream['academic.extract_exam_details']);
        if (!exam.success) return { kind: 'needs_input', reason: 'No validated exam details to preview.', fields: ['examDetails'] };
        return {
          kind: 'completed',
          receipts: [],
          output: {
            title: exam.data.title,
            calendar: 'Demo calendar (simulated)',
            account: 'none — demo mode',
            start: exam.data.start,
            end: exam.data.end ?? null,
            timeZone: exam.data.timeZone,
            location: exam.data.location ?? null,
            source: exam.data.evidence[0]?.sourceId ?? null,
          },
        };
      }
      case 'desktop.open_url':
      case 'desktop.open_app': {
        const req = DesktopRequest.safeParse(
          step.capability === 'desktop.open_url' ? { tool: 'open_url', url: input.url } : { tool: 'open_app', app: input.app },
        );
        if (!req.success) return { kind: 'failed', code: 'invalid_input', retryable: false, message: 'Rejected desktop request.' };
        const res = await this.opts.desktop.execute(req.data);
        return res.ok
          ? { kind: 'completed', output: { detail: res.detail, dryRun: res.dryRun }, receipts: [] }
          : { kind: 'failed', code: 'desktop_failed', retryable: false, message: res.error };
      }
    }

    const adapter = this.registry.forCapability(step.capability);
    if (!adapter) {
      return { kind: 'failed', code: 'unsupported_capability', retryable: false, message: `No adapter provides ${step.capability}.` };
    }
    if (this.mode === 'demo' && adapter.mode !== 'demo') {
      return { kind: 'failed', code: 'mode_mismatch', retryable: false, message: `${adapter.id} is not a demo adapter.` };
    }

    let jobInput: Record<string, unknown> = input;
    if (step.capability === 'calendar.create_event') {
      jobInput = { ...input, event: upstream['academic.extract_exam_details'] };
    }

    const key = idempotencyKey(task.id, step.id, step.capability);
    const isWrite = adapter.writeCapabilities.includes(step.capability);
    let grantIds: string[] = [];
    if (isWrite) {
      // Revalidated on every attempt, including after restart.
      const grant = checkGrant(this.opts.db, task.id, step.capability, this.opts.clock.now());
      if (!grant.ok) return { kind: 'needs_input', reason: grant.reason, fields: ['permission'] };
      grantIds = grant.grantIds;
    }

    const job = AgentJob.parse({
      taskId: task.id,
      stepId: step.id,
      capability: step.capability,
      input: jobInput,
      connectionId: step.connection_id,
      permissionGrantIds: grantIds,
      idempotencyKey: key,
      deadlineAt: new Date(this.opts.clock.now().getTime() + 60_000).toISOString(),
    });

    return isWrite ? this.executeWrite(task, step, adapter, job, signal) : adapter.execute(job, signal);
  }

  /**
   * Effect journal: record intent before sending, reconcile any uncertain
   * earlier attempt before retrying, confirm only on an observed receipt.
   */
  private async executeWrite(task: TaskRow, step: StepRow, adapter: CapabilityAdapter, job: AgentJob, signal: AbortSignal): Promise<AgentResult> {
    const key = job.idempotencyKey;
    const existing = this.repo.getEffect(key);
    const now = () => this.nowIso();

    if (existing?.status === 'confirmed' && existing.receipt_json) {
      return { kind: 'completed', output: { externalId: existing.external_id, reused: true }, receipts: [ActionReceipt.parse(JSON.parse(existing.receipt_json))] };
    }
    if (existing && (existing.status === 'in_flight' || existing.status === 'unknown')) {
      const rec = await adapter.reconcile(key);
      this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'reconcile', detail: `Reconciled uncertain ${job.capability}: ${rec.status}`, now: now() });
      if (rec.status === 'confirmed' && rec.receipt) {
        const receipt = ActionReceipt.parse(rec.receipt);
        this.repo.setEffectStatus(key, 'confirmed', now(), { externalId: receipt.externalId, receipt, reconciliation: 'confirmed_by_reconcile' });
        return { kind: 'completed', output: { externalId: receipt.externalId, reconciled: true }, receipts: [receipt] };
      }
      if (rec.status === 'unknown') {
        this.repo.setEffectStatus(key, 'unknown', now(), { reconciliation: 'unknown' });
        return { kind: 'needs_input', reason: 'The earlier attempt has an uncertain outcome and could not be reconciled. Review before retrying.', fields: ['review'] };
      }
      this.repo.setEffectStatus(key, 'prepared', now(), { reconciliation: 'not_found' });
    }
    if (!existing) {
      this.repo.insertEffect({ id: this.opts.ids('eff'), taskId: task.id, stepId: step.id, key, provider: adapter.id, operation: job.capability, digest: digest(job.input), now: now() });
    }
    this.repo.setEffectStatus(key, 'in_flight', now());

    let result: AgentResult;
    try {
      result = AgentResult.parse(await adapter.execute(job, signal));
    } catch (err) {
      this.repo.setEffectStatus(key, 'unknown', now());
      throw err;
    }
    if (result.kind === 'completed') {
      const receipt = result.receipts[0];
      if (!receipt) {
        this.repo.setEffectStatus(key, 'unknown', now());
        return { kind: 'needs_input', reason: 'The adapter reported success without a receipt.', fields: ['review'] };
      }
      this.repo.setEffectStatus(key, 'confirmed', now(), { externalId: receipt.externalId, receipt });
    } else if (result.kind === 'failed') {
      this.repo.setEffectStatus(key, 'failed', now());
    } else {
      this.repo.setEffectStatus(key, 'prepared', now()); // nothing was sent
    }
    return result;
  }

  private applyResult(stepId: string, result: AgentResult): void {
    const now = this.nowIso();
    const step = this.repo.getStep(stepId);
    if (!step) return;
    const task = this.repo.getTask(step.task_id);
    if (!task) return;
    const maxAttempts = this.opts.maxAttempts ?? 3;

    transaction(this.opts.db, () => {
      if (task.status === 'cancelled') {
        // A late result is logged, but a cancelled task never advances.
        if (result.kind === 'completed') this.repo.updateStep(step.id, { status: 'succeeded', output_json: JSON.stringify(result.output) }, now);
        this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'late_result', detail: `Result (${result.kind}) arrived after cancellation; no further steps.`, now });
        return;
      }
      const paused = task.status === 'paused';

      switch (result.kind) {
        case 'completed': {
          this.repo.updateStep(step.id, { status: 'succeeded', output_json: JSON.stringify(result.output) }, now);
          this.repo.closeWatches(task.id, 'completed', now);
          const next = this.repo.stepsFor(task.id).find((s) => s.idx > step.idx && s.status === 'pending');
          if (next) {
            this.repo.updateStep(next.id, { run_after: new Date(this.opts.clock.now().getTime() + next.delay_ms).toISOString() }, now);
            if (!paused) this.repo.updateTask(task.id, { status: 'running' }, now);
          } else {
            // The final step's work is done even if a pause was requested mid-step;
            // record the observed outcome rather than leaving the task stranded.
            if (paused) this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'completed_while_paused', detail: 'Final step finished after pause was requested.', now });
            const output = this.assembleOutput(task, result);
            this.repo.updateTask(task.id, { status: 'succeeded', output_json: JSON.stringify(output), status_reason: null, next_check_at: null }, now);
            this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content: this.completionMessage(task, output), taskId: task.id, now });
          }
          this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'step_succeeded', detail: step.capability, now });
          break;
        }
        case 'waiting': {
          this.repo.updateStep(step.id, { status: 'waiting', run_after: result.nextCheckAt }, now);
          this.repo.upsertWatch({ id: `${task.id}:${result.watchId}`, taskId: task.id, stepId: step.id, externalRef: result.watchId, nextCheckAt: result.nextCheckAt, now });
          if (!paused) this.repo.updateTask(task.id, { status: 'waiting_external', next_check_at: result.nextCheckAt, last_check_at: now }, now);
          this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'waiting', detail: `Next check ${result.nextCheckAt}`, now });
          break;
        }
        case 'needs_input': {
          this.repo.updateStep(step.id, { status: 'pending', run_after: null }, now);
          if (!paused) this.repo.updateTask(task.id, { status: 'waiting_user', status_reason: result.reason }, now);
          this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content: `"${task.title}" needs your input: ${result.reason}`, taskId: task.id, now });
          break;
        }
        case 'failed': {
          if (result.retryable && step.attempts < maxAttempts) {
            const backoff = 1000 * 2 ** Math.max(0, step.attempts - 1);
            this.repo.updateStep(step.id, { status: 'pending', run_after: new Date(this.opts.clock.now().getTime() + backoff).toISOString() }, now);
            if (!paused) this.repo.updateTask(task.id, { status: 'running', status_reason: `Retrying: ${result.message}` }, now);
            this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'retry_scheduled', detail: `${result.code}: ${result.message}`, now });
          } else {
            this.repo.updateStep(step.id, { status: 'failed' }, now);
            this.repo.skipRemainingSteps(task.id, now);
            this.repo.closeWatches(task.id, 'cancelled', now);
            this.repo.updateTask(task.id, { status: 'failed', status_reason: result.message }, now);
            this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content: `"${task.title}" failed: ${result.message}`, taskId: task.id, now });
            this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'step_failed', detail: `${result.code}: ${result.message}`, now });
          }
          break;
        }
      }
    });
  }

  private assembleOutput(task: TaskRow, last: Extract<AgentResult, { kind: 'completed' }>): unknown {
    if (task.kind === 'demo_exam') {
      const up = this.upstreamOutputs(task.id, Number.MAX_SAFE_INTEGER);
      return {
        examDetails: up['academic.extract_exam_details'],
        preview: up['calendar.preview_event'],
        receipt: last.receipts[0] ?? null,
      };
    }
    return last.output;
  }

  private completionMessage(task: TaskRow, output: unknown): string {
    if (task.kind === 'demo_exam') {
      const o = z.object({ examDetails: ExamDetails, receipt: ActionReceipt }).safeParse(output);
      if (o.success) {
        const e = o.data.examDetails;
        return (
          `Demo task complete: ${e.title}, ${formatRange(e.start, e.end, e.timeZone)}${e.location ? `, ${e.location}` : ''}. ` +
          `Source: instructor reply (fixture). DEMO RECEIPT ${o.data.receipt.externalId} — simulated; no real calendar was changed.`
        );
      }
    }
    const detail = z.object({ detail: z.string(), dryRun: z.boolean() }).safeParse(output);
    if (detail.success) return `${detail.data.detail}${detail.data.dryRun ? ' (dry run — nothing was actually opened)' : ''}.`;
    return `"${task.title}" finished.`;
  }

  private emit(): void {
    this.opts.onChange?.();
  }

  private nowIso(): string {
    return this.opts.clock.now().toISOString();
  }
}

export function formatRange(start: string, end: string | undefined, timeZone: string): string {
  const date = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(start));
  const time = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  return `${date}, ${time(start)}${end ? `–${time(end)}` : ''} (${timeZone})`;
}

/** Error summaries for activity/chat: single line, bounded, no stack. */
export function sanitizeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/\s+/g, ' ').slice(0, 200);
}
