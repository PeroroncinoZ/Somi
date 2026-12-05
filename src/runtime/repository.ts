/**
 * SQL access for the task runtime. The runtime is the only database writer;
 * main and the renderer receive views through validated messages.
 */
import { HIDDEN_NOTE, type HeadsUpView } from '../shared/heads-up';
import type { Db } from '../storage/database';
import {
  ActionReceipt,
  DEFAULT_PREFERENCES,
  InputRequest,
  Preferences,
  type EffectStatus,
  type MessageView,
  type StepStatus,
  type StepView,
  type TaskStatus,
  type TaskView,
} from '../shared/schemas';

export const DEFAULT_CONVERSATION_ID = 'conv_default';

export interface TaskRow {
  id: string;
  conversation_id: string;
  kind: string;
  title: string;
  request: string;
  status: TaskStatus;
  connection_mode: string;
  status_reason: string | null;
  input_request_json: string | null;
  output_json: string | null;
  last_check_at: string | null;
  next_check_at: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
  /** Set on a routine's child tasks (D-070). */
  parent_task_id: string | null;
}

export interface StepRow {
  id: string;
  task_id: string;
  idx: number;
  capability: string;
  title: string;
  owner: string;
  connection_id: string;
  input_json: string;
  output_json: string | null;
  status: StepStatus;
  attempts: number;
  run_after: string | null;
  delay_ms: number;
  consecutive_failures: number;
}

export interface EffectRow {
  id: string;
  task_id: string;
  step_id: string;
  idempotency_key: string;
  provider: string;
  status: EffectStatus;
  external_id: string | null;
  receipt_json: string | null;
  output_json: string | null;
}

const parseJson = (s: string | null): unknown => (s == null ? null : JSON.parse(s));

/** (course, item) → the calendar event Somi had Seori create (D-046). */
export interface CalendarWorkflowRow {
  mode: 'demo' | 'live';
  course_key: string;
  item_key: string;
  course: string;
  item: string;
  /** The task ID written in the event's description (stays the original one across updates). */
  event_task_id: string;
  event_link: string | null;
  date: string;
  start: string | null;
  time_zone: string;
  calendar: string | null;
  last_task_id: string;
  updated_at: string;
}

export class Repository {
  constructor(readonly db: Db) {}

  ensureConversation(now: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO conversations (id, created_at) VALUES (?, ?)')
      .run(DEFAULT_CONVERSATION_ID, now);
  }

  /** `speech` is what Somi may say aloud (M6): only Somi's own words, never agent results or heads-ups. */
  insertMessage(m: { id: string; role: 'user' | 'somi' | 'system'; content: string; taskId: string | null; now: string; speech?: string | null }): void {
    this.db
      .prepare('INSERT INTO messages (id, conversation_id, role, content, task_id, created_at, speech) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(m.id, DEFAULT_CONVERSATION_ID, m.role, m.content, m.taskId, m.now, m.speech ?? null);
  }

  /** Replaces a message's text (used once, when a finished task's message is re-phrased in Somi's voice). */
  updateMessage(id: string, content: string, speech?: string | null): void {
    if (speech === undefined) this.db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(content, id);
    else this.db.prepare('UPDATE messages SET content = ?, speech = ? WHERE id = ?').run(content, speech, id);
  }

  setMessageSpeech(id: string, speech: string): void {
    this.db.prepare('UPDATE messages SET speech = ? WHERE id = ? AND speech IS NULL').run(speech, id);
  }

  recordModelUsage(u: { taskId: string | null; purpose: 'plan' | 'phrase'; outcome: string; inputTokens: number; outputTokens: number; now: string }): void {
    this.db
      .prepare('INSERT INTO model_usage (task_id, purpose, outcome, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(u.taskId, u.purpose, u.outcome, u.inputTokens, u.outputTokens, u.now);
  }

  modelUsageSince(sinceIso: string): { calls: number; inputTokens: number; outputTokens: number } {
    const r = this.db
      .prepare('SELECT COUNT(*) AS calls, COALESCE(SUM(input_tokens), 0) AS i, COALESCE(SUM(output_tokens), 0) AS o FROM model_usage WHERE created_at >= ?')
      .get(sinceIso) as { calls: number; i: number; o: number };
    return { calls: r.calls, inputTokens: r.i, outputTokens: r.o };
  }

  modelCallsForTask(taskId: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM model_usage WHERE task_id = ?').get(taskId) as { n: number }).n;
  }

  headsUpSeen(hash: string): boolean {
    return this.db.prepare('SELECT 1 FROM heads_ups WHERE hash = ?').get(hash) !== undefined;
  }

  insertHeadsUp(h: { hash: string; time: string; title: string; details: string; source: string | null; hiddenFields: string[]; bubble: boolean; demo: boolean; now: string }): void {
    this.db
      .prepare('INSERT OR IGNORE INTO heads_ups (hash, time_text, title, details, source, hidden_fields, bubble, demo, first_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(h.hash, h.time, h.title, h.details, h.source, JSON.stringify(h.hiddenFields), h.bubble ? 1 : 0, h.demo ? 1 : 0, h.now);
  }

  listHeadsUps(limit = 30): HeadsUpView[] {
    const rows = this.db.prepare('SELECT * FROM heads_ups ORDER BY first_seen_at DESC, rowid DESC LIMIT ?').all(limit) as {
      hash: string; time_text: string; title: string; details: string; source: string | null; hidden_fields: string; bubble: number; demo: number; first_seen_at: string;
    }[];
    return rows.map((r) => ({
      id: r.hash,
      time: r.time_text,
      title: r.title,
      details: r.details,
      source: r.source,
      hiddenNote: (JSON.parse(r.hidden_fields) as string[]).length > 0 ? HIDDEN_NOTE : null,
      bubble: r.bubble === 1,
      seenAt: r.first_seen_at,
      demo: r.demo === 1,
    }));
  }

  getWatchState<T>(key: string): T | null {
    const r = this.db.prepare('SELECT value_json FROM watch_state WHERE key = ?').get(key) as { value_json: string } | undefined;
    return r ? (JSON.parse(r.value_json) as T) : null;
  }

  setWatchState(key: string, value: unknown, now: string): void {
    this.db
      .prepare('INSERT INTO watch_state (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at')
      .run(key, JSON.stringify(value), now);
  }

  getCalendarWorkflow(mode: 'demo' | 'live', courseKey: string, itemKey: string): CalendarWorkflowRow | undefined {
    return this.db.prepare('SELECT * FROM calendar_workflows WHERE mode = ? AND course_key = ? AND item_key = ?').get(mode, courseKey, itemKey) as
      | CalendarWorkflowRow
      | undefined;
  }

  upsertCalendarWorkflow(r: CalendarWorkflowRow): void {
    this.db
      .prepare(
        `INSERT INTO calendar_workflows (mode, course_key, item_key, course, item, event_task_id, event_link, date, start, time_zone, calendar, last_task_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (mode, course_key, item_key) DO UPDATE SET
           course = excluded.course, item = excluded.item, event_task_id = excluded.event_task_id, event_link = excluded.event_link,
           date = excluded.date, start = excluded.start, time_zone = excluded.time_zone, calendar = excluded.calendar,
           last_task_id = excluded.last_task_id, updated_at = excluded.updated_at`,
      )
      .run(r.mode, r.course_key, r.item_key, r.course, r.item, r.event_task_id, r.event_link, r.date, r.start, r.time_zone, r.calendar, r.last_task_id, r.updated_at);
  }

  /** The approval policy a task ran under, if it ran without asking (grant source "policy:<tier>"). */
  policyFor(taskId: string): string | null {
    const r = this.db.prepare(`SELECT source FROM grants WHERE task_id = ? AND (source LIKE 'policy:%' OR source LIKE 'routine:%') ORDER BY created_at LIMIT 1`).get(taskId) as
      | { source: string }
      | undefined;
    return r?.source ?? null;
  }

  insertTask(t: { id: string; kind: string; title: string; request: string; mode: string; now: string; parentId?: string | null }): void {
    this.db
      .prepare(
        `INSERT INTO tasks (id, conversation_id, kind, title, request, status, connection_mode, created_at, updated_at, parent_task_id)
         VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)`,
      )
      .run(t.id, DEFAULT_CONVERSATION_ID, t.kind, t.title, t.request, t.mode, t.now, t.now, t.parentId ?? null);
  }

  /** Sera/Seori requests still open (not part of a routine), newest first. */
  openAgentTasks(): TaskRow[] {
    return this.db
      .prepare(
        `SELECT * FROM tasks WHERE status NOT IN ('succeeded', 'failed', 'cancelled') AND kind IN ('muse_task', 'instinct_task') AND parent_task_id IS NULL
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all() as unknown as TaskRow[];
  }

  /** A routine run's child tasks, in creation order. */
  childTasks(parentId: string): TaskRow[] {
    return this.db.prepare('SELECT * FROM tasks WHERE parent_task_id = ? ORDER BY created_at, rowid').all(parentId) as unknown as TaskRow[];
  }

  insertStep(s: {
    id: string; taskId: string; idx: number; capability: string; title: string; owner: string;
    connectionId: string; input: unknown; runAfter: string | null; delayMs: number; now: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO steps (id, task_id, idx, capability, title, owner, connection_id, depends_on_json, input_json,
           status, run_after, delay_ms, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
      )
      .run(
        s.id, s.taskId, s.idx, s.capability, s.title, s.owner, s.connectionId,
        JSON.stringify(s.idx > 0 ? [s.idx - 1] : []), JSON.stringify(s.input), s.runAfter, s.delayMs, s.now, s.now,
      );
  }

  insertGrant(g: { id: string; taskId: string; source: string; toolScope: string[]; resourceScope: string; now: string }): void {
    this.db
      .prepare('INSERT INTO grants (id, task_id, source, tool_scope, resource_scope, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(g.id, g.taskId, g.source, JSON.stringify(g.toolScope), g.resourceScope, g.now);
  }

  getTask(id: string): TaskRow | undefined {
    return this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined;
  }

  getStep(id: string): StepRow | undefined {
    return this.db.prepare('SELECT * FROM steps WHERE id = ?').get(id) as StepRow | undefined;
  }

  stepsFor(taskId: string): StepRow[] {
    return this.db.prepare('SELECT * FROM steps WHERE task_id = ? ORDER BY idx').all(taskId) as unknown as StepRow[];
  }

  updateTask(id: string, fields: Partial<Pick<TaskRow, 'status' | 'status_reason' | 'input_request_json' | 'output_json' | 'last_check_at' | 'next_check_at'>>, now: string): void {
    const entries = Object.entries(fields);
    const sets = entries.map(([k]) => `${k} = ?`).join(', ');
    this.db
      .prepare(`UPDATE tasks SET ${sets}${sets ? ', ' : ''}updated_at = ?, revision = revision + 1 WHERE id = ?`)
      .run(...entries.map(([, v]) => v as string | null), now, id);
  }

  updateStep(id: string, fields: Partial<Pick<StepRow, 'status' | 'output_json' | 'run_after' | 'attempts' | 'consecutive_failures' | 'input_json'>>, now: string): void {
    const entries = Object.entries(fields);
    const sets = entries.map(([k]) => `${k} = ?`).join(', ');
    this.db
      .prepare(`UPDATE steps SET ${sets}${sets ? ', ' : ''}updated_at = ? WHERE id = ?`)
      .run(...entries.map(([, v]) => v as string | number | null), now, id);
  }

  /** The earliest unfinished step of each active task, if it is due. */
  dueSteps(nowIso: string): StepRow[] {
    return this.db
      .prepare(
        `SELECT s.* FROM steps s JOIN tasks t ON t.id = s.task_id
         WHERE t.status IN ('queued', 'running', 'waiting_external')
           AND s.status IN ('pending', 'waiting')
           AND s.idx = (SELECT MIN(idx) FROM steps s2 WHERE s2.task_id = s.task_id AND s2.status NOT IN ('succeeded', 'skipped'))
           AND (s.run_after IS NULL OR s.run_after <= ?)
         ORDER BY s.run_after, t.created_at`,
      )
      .all(nowIso) as unknown as StepRow[];
  }

  nextDueAt(): string | null {
    const row = this.db
      .prepare(
        `SELECT MIN(COALESCE(s.run_after, '')) AS next FROM steps s JOIN tasks t ON t.id = s.task_id
         WHERE t.status IN ('queued', 'running', 'waiting_external')
           AND s.status IN ('pending', 'waiting')
           AND s.idx = (SELECT MIN(idx) FROM steps s2 WHERE s2.task_id = s.task_id AND s2.status NOT IN ('succeeded', 'skipped'))`,
      )
      .get() as { next: string | null } | undefined;
    return row?.next ?? null;
  }

  /** Steps interrupted by quit/crash go back to pending. Returns their ids. */
  resetInterruptedSteps(now: string): string[] {
    const rows = this.db.prepare(`SELECT id FROM steps WHERE status = 'running'`).all() as { id: string }[];
    this.db.prepare(`UPDATE steps SET status = 'pending', updated_at = ? WHERE status = 'running'`).run(now);
    return rows.map((r) => r.id);
  }

  skipRemainingSteps(taskId: string, now: string): void {
    this.db
      .prepare(`UPDATE steps SET status = 'skipped', updated_at = ? WHERE task_id = ? AND status IN ('pending', 'waiting')`)
      .run(now, taskId);
  }

  upsertWatch(w: { id: string; taskId: string; stepId: string; externalRef: string; nextCheckAt: string; now: string }): void {
    this.db
      .prepare(
        `INSERT INTO watches (id, task_id, step_id, external_ref, status, next_check_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET next_check_at = excluded.next_check_at, updated_at = excluded.updated_at`,
      )
      .run(w.id, w.taskId, w.stepId, w.externalRef, w.nextCheckAt, w.now, w.now);
  }

  closeWatches(taskId: string, status: 'completed' | 'cancelled', now: string): void {
    this.db
      .prepare(`UPDATE watches SET status = ?, next_check_at = NULL, updated_at = ? WHERE task_id = ? AND status = 'active'`)
      .run(status, now, taskId);
  }

  getEffect(idempotencyKey: string): EffectRow | undefined {
    return this.db.prepare('SELECT * FROM effects WHERE idempotency_key = ?').get(idempotencyKey) as EffectRow | undefined;
  }

  insertEffect(e: { id: string; taskId: string; stepId: string; key: string; provider: string; operation: string; digest: string; now: string }): void {
    this.db
      .prepare(
        `INSERT INTO effects (id, task_id, step_id, idempotency_key, provider, operation, request_digest, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'prepared', ?, ?)`,
      )
      .run(e.id, e.taskId, e.stepId, e.key, e.provider, e.operation, e.digest, e.now, e.now);
  }

  setEffectStatus(key: string, status: EffectStatus, now: string, extra: { externalId?: string; receipt?: ActionReceipt; reconciliation?: string; output?: unknown } = {}): void {
    this.db
      .prepare(
        `UPDATE effects SET status = ?, external_id = COALESCE(?, external_id), receipt_json = COALESCE(?, receipt_json),
           reconciliation = COALESCE(?, reconciliation), output_json = COALESCE(?, output_json), updated_at = ? WHERE idempotency_key = ?`,
      )
      .run(
        status, extra.externalId ?? null, extra.receipt ? JSON.stringify(extra.receipt) : null, extra.reconciliation ?? null,
        extra.output === undefined ? null : JSON.stringify(extra.output), now, key,
      );
  }

  /** Effects a task performed or may have performed (for the cancellation report). */
  listEffectOutcomes(taskId: string): { operation: string; status: string }[] {
    return this.db.prepare('SELECT operation, status FROM effects WHERE task_id = ? ORDER BY created_at').all(taskId) as { operation: string; status: string }[];
  }

  /** The newest task that hasn't finished (what "cancel that task" means). */
  latestActiveTaskId(): string | null {
    const row = this.db
      .prepare(`SELECT id FROM tasks WHERE status NOT IN ('succeeded', 'failed', 'cancelled') AND parent_task_id IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1`)
      .get() as { id: string } | undefined;
    return row?.id ?? null;
  }

  countEffects(taskId: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM effects WHERE task_id = ?').get(taskId) as { n: number }).n;
  }

  logActivity(a: { taskId?: string | null; stepId?: string | null; kind: string; detail: string; now: string }): void {
    this.db
      .prepare('INSERT INTO activity (task_id, step_id, kind, detail, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(a.taskId ?? null, a.stepId ?? null, a.kind, a.detail.slice(0, 500), a.now);
  }

  activityFor(taskId: string): { kind: string; detail: string }[] {
    return this.db.prepare('SELECT kind, detail FROM activity WHERE task_id = ? ORDER BY id').all(taskId) as {
      kind: string;
      detail: string;
    }[];
  }

  getPreferences(): Preferences {
    const rows = this.db.prepare('SELECT key, value_json FROM preferences').all() as { key: string; value_json: string }[];
    const merged: Record<string, unknown> = { ...DEFAULT_PREFERENCES };
    for (const r of rows) {
      if (!(r.key in DEFAULT_PREFERENCES)) continue;
      const candidate = { ...merged, [r.key]: JSON.parse(r.value_json) };
      // Ignore a corrupt individual preference rather than failing startup.
      if (Preferences.safeParse(candidate).success) merged[r.key] = candidate[r.key];
    }
    return Preferences.parse(merged);
  }

  /**
   * One-time (D-066): iMessage became the default doorbell. A saved "manual"
   * with Sera's handle set came from the old opt-in default, so it switches to
   * iMessage once. Choosing manual again afterwards sticks. Returns true if changed.
   */
  migrateDoorbellDefault(now: string): boolean {
    const marker = 'migration:doorbell-imessage';
    if (this.db.prepare('SELECT 1 FROM preferences WHERE key = ?').get(marker)) return false;
    const row = this.db.prepare("SELECT value_json FROM preferences WHERE key = 'instinct'").get() as { value_json: string } | undefined;
    let changed = false;
    if (row) {
      try {
        const v = JSON.parse(row.value_json) as { doorbell?: unknown; handle?: unknown };
        if (v.doorbell === 'manual' && typeof v.handle === 'string' && v.handle) {
          this.setPreference('instinct', { ...v, doorbell: 'imessage' }, now);
          changed = true;
        }
      } catch {
        // A corrupt row is ignored by getPreferences anyway.
      }
    }
    this.setPreference(marker, true, now);
    return changed;
  }

  setPreference(key: string, value: unknown, now: string): void {
    this.db
      .prepare(
        `INSERT INTO preferences (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), now);
  }

  listMessages(limit = 200): MessageView[] {
    const rows = this.db
      .prepare('SELECT * FROM (SELECT rowid AS seq, * FROM messages ORDER BY created_at DESC, rowid DESC LIMIT ?) ORDER BY created_at, seq')
      .all(limit) as { id: string; role: MessageView['role']; content: string; created_at: string; task_id: string | null; speech: string | null }[];
    return rows.map((r) => ({ id: r.id, role: r.role, content: r.content, createdAt: r.created_at, taskId: r.task_id, speech: r.speech }));
  }

  listTasks(limit = 30): TaskView[] {
    const tasks = this.db
      .prepare('SELECT * FROM tasks ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(limit) as unknown as TaskRow[];
    return tasks.map((t) => this.taskView(t));
  }

  taskView(t: TaskRow): TaskView {
    const steps: StepView[] = this.stepsFor(t.id).map((s) => ({
      id: s.id,
      index: s.idx,
      capability: s.capability,
      title: s.title,
      owner: s.owner,
      status: s.status,
      attempts: s.attempts,
      runAfter: s.run_after,
      output: parseJson(s.output_json),
    }));
    const receipts = (
      this.db
        .prepare(`SELECT receipt_json FROM effects WHERE task_id = ? AND status = 'confirmed' AND receipt_json IS NOT NULL`)
        .all(t.id) as { receipt_json: string }[]
    ).map((r) => ActionReceipt.parse(JSON.parse(r.receipt_json)));
    return {
      id: t.id,
      title: t.title,
      request: t.request,
      status: t.status,
      connectionMode: t.connection_mode as TaskView['connectionMode'],
      createdAt: t.created_at,
      updatedAt: t.updated_at,
      lastCheckAt: t.last_check_at,
      nextCheckAt: t.next_check_at,
      statusReason: t.status_reason,
      inputRequest: t.input_request_json ? InputRequest.parse(JSON.parse(t.input_request_json)) : null,
      steps,
      receipts,
      output: parseJson(t.output_json),
      policy: this.policyFor(t.id),
      parentId: t.parent_task_id ?? null,
    };
  }
}
