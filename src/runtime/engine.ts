/**
 * Task runtime engine. Owns all database mutations, task transitions, step
 * execution, the effect journal and scheduling. Ordinary code does the
 * waiting and retrying; no model polling loops (AGENTS.md).
 */
import { effectiveDoorbell } from '../shared/messages';
import { moneyCardLine } from '../shared/money';
import { fromTyped, fromVoice, languageName, replyLanguage, type LanguageSettings } from '../shared/language';
import { createHash, randomBytes as cryptoRandomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../storage/database';
import { transaction } from '../storage/database';
import { AdapterRegistry } from '../adapters/registry';
import type { CapabilityAdapter } from '../adapters/types';
import { CreateRowOutput, MuseScope, instinctWakeMessage, newMuseTaskId } from '../adapters/muse-bridge';
import { COURSE_CALENDAR_KIND } from '../agents/course-calendar';
import { calendarMatches, findEventLink, parseAnswerLine, seoriInstruction, workflowKey, type ValidatedDate } from '../shared/course-date';
import { museResourceScope, parseBridgeIntent, planInstinctTask, planMuseTask } from '../agents/muse-planner';
import { museSettingsComplete, sheetSettingsComplete } from '../shared/muse';
import { DEFAULT_PACING, planDemoRequest, type DemoPacing, type DesktopPlanning, type Plan } from '../agents/demo-planner';
import { ClaudeProvider, DeterministicProvider, bridgeScopes, buildStep, type ModelProvider, type PlanContext, type ReplyLanguage, type SummaryInput, type TaskPlan, type TurnPlan } from '../agents/model-planner';
import { mergeByConstruct } from '../agents/routing';
import { asksAgain, sameRequest } from '../agents/duplicates';
import {
  ROUTINE_FAN_IN,
  ROUTINE_KIND,
  Routine,
  RoutineId,
  RoutineSettings,
  type RoutineOp,
  isApproved,
  matchRoutine,
  routineMoneyProblem,
  normalizeTrigger,
  stepsHash,
  toPlannerStep,
  describeStep,
} from '../shared/routines';
import type { ModelBridge, ModelUsage } from '../shared/model';
import { WORKERS, type WorkerId } from '../agents/workers';
import { deriveCharacterState } from '../shared/character';
import { DesktopRequest, type DesktopResult, type ResolveRequest, type ResolveResult } from '../shared/desktop';
import {
  ActionReceipt,
  AgentJob,
  AgentResult,
  ExamDetails,
  InputRequest,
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
import { FocusGuard } from './focus-guard';
import { FocusOp } from '../shared/focus';

/** A desktop step's stored input → the request main validates again. */
function desktopRequestFor(capability: string, input: Record<string, unknown>): unknown {
  switch (capability) {
    case 'desktop.open_url':
      return { tool: 'open_url', url: input.url };
    case 'desktop.open_app':
      return { tool: 'open_app', app: input.app };
    case 'desktop.open_private':
      return { tool: 'open_private', browser: input.browser, url: input.url ?? null };
    case 'desktop.play_spotify':
      return { tool: 'play_spotify', uri: input.uri, name: input.name };
    default:
      return { tool: 'open_url_in', browser: input.browser, url: input.url ?? null };
  }
}

export interface DesktopBridge {
  execute(request: DesktopRequest): Promise<DesktopResult>;
  /** Installed-app resolution (main owns the scan, D-060). */
  resolve(request: ResolveRequest): Promise<ResolveResult>;
}

export interface EngineOptions {
  db: Db;
  clock: Clock;
  ids: IdGenerator;
  adapters: CapabilityAdapter[];
  connections: ConnectionInfo[] | ((mode: 'demo' | 'live', prefs: Preferences) => ConnectionInfo[]);
  /** demo (default): demo adapters only, zero external requests. live: live adapters allowed. */
  mode?: 'demo' | 'live';
  /** Live only: whether a Muse or Instinct task can be prepared now (Google connected etc.). */
  museReadiness?: () => Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Live only: Somi's model, brokered by main (M2). Without it the deterministic planner is used. */
  model?: ModelBridge;
  /** Extra read-only state for the snapshot (Sera heads-ups, D-052). */
  extraSnapshot?: () => Partial<Pick<RuntimeSnapshot, 'headsUps' | 'headsUpWatch'>>;
  /** Called after preferences change (the heads-up watcher re-checks its header). */
  onPreferencesChanged?: () => void;
  randomBytes?: (n: number) => Buffer;
  desktop: DesktopBridge;
  pacing?: DemoPacing;
  /** When false, nothing runs until runDueWork() is called (tests). */
  autoSchedule?: boolean;
  /** Focus guard line picking (tests pass a fixed source); Math.random otherwise. */
  random?: () => number;
  maxAttempts?: number;
  onChange?: () => void;
}

export type ControlAction = 'pause' | 'resume' | 'cancel';

/** "Cancel that task", "stop the task", "cancel it" (typed or spoken). Anything longer goes to the planner. */
export const CANCEL_COMMAND = /^(?:please\s+)?(?:cancel|stop)(?:\s+(?:that|the|this|my|last|current|it))?(?:\s+(?:task|request|job|one))?(?:\s+please)?[.!]?$/i;
const TERMINAL: readonly TaskStatus[] = ['succeeded', 'failed', 'cancelled'];

/** A Sera/Seori task's instruction, from its stored scope. */
function scopeInstruction(input: unknown): string | null {
  const s = z.object({ scope: z.object({ instruction: z.string() }) }).safeParse(input);
  return s.success ? s.data.scope.instruction : null;
}

const constructName = (t: TaskRow) => (t.kind === 'instinct_task' ? 'Sera' : 'Seori');

/** A task's state in plain words, as chat says it. */
function plainStatus(t: TaskRow): string {
  switch (t.status) {
    case 'waiting_external':
      return 'waiting for the result';
    case 'waiting_user':
      return 'waiting for you in Tasks';
    case 'paused':
      return 'paused';
    default:
      return 'running';
  }
}

/** What Speech to Text detected for a spoken message (D-076). */
export interface VoiceLanguage {
  language: string | null;
  probability: number | null;
}

/** The routine parent step's stored state (D-070). */
const FanInState = z.object({
  routineId: z.string(),
  routineName: z.string(),
  deadlineAt: z.string(),
  reported: z.array(z.string()),
  partialSentAt: z.string().nullable(),
});

/** A finished routine run's reply, when it has one (a desktop-only run that opened everything has none). */
function routineReplyOf(output: unknown): { content: string; speech: string } | null {
  const o = z.object({ reply: z.string(), speech: z.string() }).safeParse(output);
  return o.success ? { content: o.data.reply, speech: o.data.speech } : null;
}


function effectLabel(operation: string): string {
  const labels: Record<string, string> = {
    'muse.create_row': 'a row was added to the task sheet',
    'muse.send_email': 'the email to Seori was sent',
    'bridge.send_imessage': 'the iMessage to Sera was sent',
  };
  return labels[operation] ?? `${operation} ran`;
}

/** A desktop step's output from a real open (not a dry run). */
const isOpened = (output: unknown) => z.object({ dryRun: z.literal(false) }).safeParse(output).success;
const failedSpeech = (title: string) => `"${title}" didn't finish. The details are in chat.`;

const MAX_TIMER_MS = 2 ** 31 - 1;
/** SOMI_DESIGN.md §7: at most eight model calls per task execution segment. */
const MAX_MODEL_CALLS_PER_TASK = 8;

function fromPlan(plan: Plan): TurnPlan {
  return plan.kind === 'reply' ? { reply: plan.reply, tasks: [] } : { reply: plan.reply, tasks: [plan] };
}

export class TaskEngine {
  private readonly repo: Repository;
  private readonly registry: AdapterRegistry;
  private readonly aborts = new Map<string, AbortController>();
  private planning = false;
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private pumping: Promise<void> | null = null;
  private pumpAgain = false;

  private readonly provider: ModelProvider;
  /** Site limits, nagging and the blocking screen (M9, D-074). */
  readonly focus: FocusGuard;

  constructor(private readonly opts: EngineOptions) {
    // Demo mode never constructs a model client: only live mode with a bridge uses Claude.
    this.provider = opts.model && (opts.mode ?? 'demo') === 'live' ? new ClaudeProvider(opts.model) : new DeterministicProvider();
    this.repo = new Repository(opts.db);
    this.registry = new AdapterRegistry(opts.adapters);
    this.repo.ensureConversation(this.nowIso());
    this.focus = new FocusGuard({
      db: opts.db,
      clock: opts.clock,
      mode: this.mode,
      newId: () => this.opts.ids('focus').replace(/^focus_/, ''),
      random: opts.random,
      timeZone: () => this.repo.getPreferences().timeZone,
      logActivity: (detail) => this.repo.logActivity({ taskId: null, kind: 'focus_block', detail, now: this.nowIso() }),
      say: (content) => this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content, taskId: null, now: this.nowIso(), speech: null }),
      freshLine: (input) =>
        this.provider.focusLine(input, { replyLanguage: this.replyLang(), modelAllowed: () => this.modelBlockedReason(null), recordUsage: (purpose, outcome, usage) => this.recordUsage(null, purpose, outcome, usage) }),
      onChange: () => this.opts.onChange?.(),
    });
  }

  get mode(): 'demo' | 'live' {
    return this.opts.mode ?? 'demo';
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

  async handleChat(text: string, opts: { voice?: VoiceLanguage } = {}): Promise<{ taskId: string | null }> {
    const now = this.nowIso();
    const history = this.repo.listMessages(40).map((m) => ({ role: m.role, content: m.content }));
    this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'user', content: text, taskId: null, now });
    // Spoken: Speech to Text's detected language decides, before any reply is written (D-076).
    if (opts.voice) {
      const v = opts.voice;
      this.setLanguage((l) => fromVoice(l, v.language, v.probability), `detected from your voice (${Math.round((v.probability ?? 0) * 100)}% sure)`);
    }
    if (CANCEL_COMMAND.test(text.trim())) {
      // "Cancel that task", typed or spoken: the same cancellation as the button, reporting what really happened.
      const target = this.repo.latestActiveTaskId();
      const reply = target ? this.cancelWithOutcome(target) : "There's no running task to cancel.";
      this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content: reply, taskId: target, now: this.nowIso(), speech: reply });
      this.emit();
      return { taskId: target };
    }
    const hit = matchRoutine(text, this.repo.getPreferences().routines.items);
    if (hit) {
      // A routine trigger runs its fixed steps: no planner call (D-070).
      return this.startRoutine(hit.routine, text, `Matched the trigger "${hit.trigger}"${hit.distance ? ` (${hit.distance} edit${hit.distance === 1 ? '' : 's'} away)` : ''}; no planner call.`);
    }
    this.planning = true;
    this.emit();
    let firstTaskId: string | null = null;
    try {
      const planned = await this.planTurn(text, history, opts.voice !== undefined);
      // Typed: the planner's user_language, only when clear and different. A voice turn was decided above.
      if (!opts.voice && planned.userLanguage) {
        const said = planned.userLanguage;
        this.setLanguage((l) => fromTyped(l, said), 'detected from your message');
      }
      const { turn, already } = this.withoutDuplicates(planned, text);
      transaction(this.opts.db, () => {
        for (const plan of turn.tasks) {
          const id = this.createTask(plan, text, now);
          firstTaskId ??= id;
        }
        for (const t of already) {
          firstTaskId ??= t.id;
          this.repo.logActivity({ taskId: t.id, kind: 'duplicate', detail: 'A follow-up asked for the same request again; Somi did not send a second one.', now });
        }
        this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content: turn.reply, taskId: firstTaskId, now, speech: turn.reply });
        for (const detail of turn.notes ?? []) this.repo.logActivity({ taskId: firstTaskId, kind: 'routing', detail, now });
      });
    } finally {
      this.planning = false;
    }
    this.emit();
    this.kick();
    return { taskId: firstTaskId };
  }

  /** Inserts one planned task, its steps, and (for a request or a policy decision) its grant. */
  private createTask(plan: TaskPlan, request: string, now: string, parentId: string | null = null): string {
    const id = this.opts.ids('task');
    const startMs = this.opts.clock.now().getTime();
    this.repo.insertTask({ id, kind: plan.taskKind, title: plan.title, request, mode: plan.connectionMode ?? 'demo', now, parentId });
    plan.steps.forEach((s, idx) => {
      const known = (WORKERS[s.owner as WorkerId]?.capabilities as readonly string[] | undefined)?.includes(s.capability);
      if (!known) throw new Error(`Planner produced capability ${s.capability} outside worker ${s.owner}`);
      this.repo.insertStep({
        id: this.opts.ids('step'), taskId: id, idx, capability: s.capability, title: s.title,
        owner: WORKERS[s.owner].label, connectionId: s.connectionId, input: s.input,
        runAfter: idx === 0 ? new Date(startMs + s.delayMs).toISOString() : null, delayMs: s.delayMs, now,
      });
    });
    const source = plan.grantSource ?? 'user_request';
    if (plan.grantScopes.length > 0) {
      this.repo.insertGrant({ id: this.opts.ids('grant'), taskId: id, source, toolScope: plan.grantScopes, resourceScope: plan.resourceScope ?? 'demo-calendar', now });
    }
    this.repo.logActivity({ taskId: id, kind: 'created', detail: `Task created from chat (${plan.steps.length} steps).`, now });
    for (const detail of plan.notes ?? []) this.repo.logActivity({ taskId: id, kind: 'routing', detail, now });
    if (source.startsWith('policy:')) {
      this.repo.logActivity({ taskId: id, kind: 'policy', detail: `Runs without asking under the approval policy (${source}).`, now });
    }
    if (source.startsWith('routine:')) {
      this.repo.logActivity({ taskId: id, kind: 'policy', detail: `Runs without asking: you approved exactly this routine's steps (${source}).`, now });
    }
    return id;
  }

  // -------------------------------------------------------------------------
  // Routines (M8 Part 4, D-070)
  // -------------------------------------------------------------------------

  /**
   * Runs a routine's fixed steps. Sera's and Seori's requests merge into one
   * row each (labelled sections); desktop steps run right away. A parent task
   * waits for its children, then Somi replies once.
   */
  private async startRoutine(routine: Routine, request: string, how: string): Promise<{ taskId: string | null }> {
    const say = (content: string, taskId: string | null = null) => {
      this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content, taskId, now: this.nowIso(), speech: content });
      this.emit();
      return { taskId };
    };
    if (!isApproved(routine)) {
      return say(
        `"${routine.name}" ${routine.approval ? 'has changed since you approved it' : "isn't approved yet"}, so I didn't run anything. Open Settings → Routines, check its steps and save it to approve them.`,
      );
    }
    const prefs = this.repo.getPreferences();
    const ctx = this.planContext(request, []);
    const steps = routine.steps.map(toPlannerStep);
    const labels = routine.steps.map((s) => (s.agent === 'desktop' ? null : s.label));
    const merged = mergeByConstruct(
      steps.map((step) => ({ step, notes: [] })),
      labels,
    );
    const source = `routine:${routine.id}`;
    const children: TaskPlan[] = [];
    const problems: string[] = [];
    for (const { step, notes } of merged) {
      if (step.agent !== 'desktop' && this.mode !== 'live') {
        problems.push(`${step.agent === 'instinct' ? "Sera's" : "Seori's"} part needs live mode (Settings → Mode); demo mode contacts no one.`);
        continue;
      }
      const built = await buildStep(step, ctx);
      if ('problem' in built) {
        problems.push(built.problem);
        continue;
      }
      if (built.money) {
        // Money actions always ask, so a routine never runs one (D-075).
        problems.push(`${step.agent === 'instinct' ? "Sera's" : "Seori's"} part is a money action. Those always ask, so routines can't run them; ask me directly instead.`);
        continue;
      }
      // The grant covers exactly what this step does: the desktop action, or the construct's one row and doorbell.
      const grantScopes = step.agent === 'desktop' ? built.plan.steps.map((s) => s.capability) : bridgeScopes(step.agent, prefs);
      children.push({ ...built.plan, grantScopes, grantSource: source, notes: [...notes, `Part of routine "${routine.name}".`] });
    }
    if (children.length === 0) return say(`I couldn't run "${routine.name}":\n${problems.map((p) => `• ${p}`).join('\n')}`);

    const now = this.nowIso();
    const deadlineAt = new Date(this.opts.clock.now().getTime() + prefs.routines.deadlineMinutes * 60_000).toISOString();
    const parent: TaskPlan = {
      kind: 'task',
      taskKind: ROUTINE_KIND,
      title: `Routine: ${routine.name}`,
      reply: '',
      connectionMode: this.mode,
      grantScopes: [],
      steps: [
        {
          capability: ROUTINE_FAN_IN,
          title: 'Wait for every part, then reply once',
          owner: 'somi',
          connectionId: 'somi',
          input: { routineId: routine.id, routineName: routine.name, deadlineAt, reported: [], partialSentAt: null },
          delayMs: 0,
        },
      ],
    };
    const agents = children.filter((c) => c.taskKind !== 'desktop');
    const lines = [
      ...children.filter((c) => c.taskKind === 'desktop').map((c) => `• ${c.reply.replace(/\s+$/, '')}`),
      ...agents.map((c) => `• ${c.title}: running now, read-only (approved with this routine).`),
      ...problems.map((p) => `• ${p}`),
    ];
    const head = agents.length
      ? `Running "${routine.name}". I'll reply once ${agents.length === 1 ? 'the answer is' : 'both answers are'} back.`
      : `Running "${routine.name}".`;
    let parentId = '';
    transaction(this.opts.db, () => {
      parentId = this.createTask(parent, request, now);
      for (const child of children) this.createTask(child, request, now, parentId);
      this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content: [head, ...lines].join('\n'), taskId: parentId, now, speech: head });
      this.repo.logActivity({ taskId: parentId, kind: 'routing', detail: how, now });
    });
    this.emit();
    this.kick();
    return { taskId: parentId };
  }

  /** Settings → Routines: save (approving exactly the shown steps), enable, delete, run now, deadline. */
  routines(op: RoutineOp): Preferences {
    const now = this.nowIso();
    const settings = this.repo.getPreferences().routines;
    let items = [...settings.items];
    let deadlineMinutes = settings.deadlineMinutes;
    let log: string | null = null;
    switch (op.op) {
      case 'save': {
        const d = op.draft;
        const existing = d.id ? items.find((r) => r.id === d.id) : undefined;
        if (d.id && !existing) throw new Error('That routine no longer exists.');
        const id = existing?.id ?? RoutineId.parse(`rt_${this.opts.ids('routine').replace(/^routine_/, '').toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40)}`);
        const draft = Routine.safeParse({ id, name: d.name, enabled: d.enabled, triggers: d.triggers, steps: d.steps, approval: null });
        if (!draft.success) throw new Error(draft.error.issues[0]?.message ?? 'That routine is not valid.');
        const r = draft.data;
        const money = routineMoneyProblem(r.steps);
        if (money) throw new Error(money);
        for (const t of r.triggers) {
          const clash = items.find((o) => o.id !== r.id && o.triggers.some((x) => normalizeTrigger(x) === normalizeTrigger(t)));
          if (clash) throw new Error(`"${t}" already starts "${clash.name}".`);
        }
        // Saving approves exactly these steps (Settings shows each one's tier first). Without approve, an
        // earlier approval only carries over when the steps are unchanged, so an edited step needs approving again.
        const hash = stepsHash(r.steps);
        r.approval = op.approve ? { stepsHash: hash, approvedAt: now } : existing?.approval?.stepsHash === hash ? existing.approval : null;
        items = existing ? items.map((o) => (o.id === r.id ? r : o)) : [...items, r];
        log = op.approve
          ? `Approved routine "${r.name}" (${hash}): ${r.steps.map(describeStep).join(' · ')}. Read-only; no write steps.`
          : `Saved routine "${r.name}"${r.approval ? '' : ' (not approved: it will not run until you approve it)'}.`;
        break;
      }
      case 'enable': {
        const r = items.find((o) => o.id === op.id);
        if (!r) throw new Error('That routine no longer exists.');
        items = items.map((o) => (o.id === op.id ? { ...o, enabled: op.enabled } : o));
        log = `${op.enabled ? 'Enabled' : 'Disabled'} routine "${r.name}".`;
        break;
      }
      case 'delete': {
        const r = items.find((o) => o.id === op.id);
        if (!r) throw new Error('That routine no longer exists.');
        items = items.filter((o) => o.id !== op.id);
        log = `Deleted routine "${r.name}".`;
        break;
      }
      case 'deadline':
        deadlineMinutes = op.minutes;
        break;
    }
    // Validated before writing: a preference that fails to parse would be silently ignored on read.
    const next = RoutineSettings.parse({ items, deadlineMinutes });
    transaction(this.opts.db, () => {
      this.repo.setPreference('routines', next, now);
      if (log) this.repo.logActivity({ kind: 'routine', detail: log, now });
    });
    this.emit();
    return this.repo.getPreferences();
  }

  /** Settings → Routines → Run now: the same run a trigger starts (approval still required). */
  async runRoutine(id: string): Promise<{ taskId: string | null }> {
    const routine = this.repo.getPreferences().routines.items.find((r) => r.id === id);
    if (!routine) throw new Error('That routine no longer exists.');
    this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'user', content: `Run "${routine.name}"`, taskId: null, now: this.nowIso() });
    return this.startRoutine(routine, `Run "${routine.name}"`, 'Started from Settings → Routines (Run now); no planner call.');
  }

  /**
   * The routine's parent step. All children finished → one reply (one model
   * call). Deadline passed with some still working → a partial reply that
   * names them, then a late follow-up when they finish. Children nudge this
   * step when they finish, so nothing polls a model.
   */
  private async routineFanIn(task: TaskRow, step: StepRow, input: Record<string, unknown>): Promise<AgentResult> {
    const st = FanInState.safeParse(input);
    if (!st.success) return { kind: 'failed', code: 'invalid_input', retryable: false, message: 'The routine run is missing its state.' };
    const { reported, partialSentAt, deadlineAt } = st.data;
    const children = this.repo.childTasks(task.id);
    const open = children.filter((c) => !TERMINAL.includes(c.status));
    const fresh = children.filter((c) => TERMINAL.includes(c.status) && !reported.includes(c.id));
    const now = this.opts.clock.now();
    const past = now.getTime() >= Date.parse(deadlineAt);
    if (open.length === 0) {
      const reply = await this.routineReply(task, st.data.routineName, fresh, [], partialSentAt !== null);
      return {
        kind: 'completed',
        receipts: [],
        output: { routine: st.data.routineName, reply: reply?.content ?? null, speech: reply?.speech ?? null, children: children.map((c) => ({ id: c.id, status: c.status })) },
      };
    }
    if (past && partialSentAt === null) {
      const reply = await this.routineReply(task, st.data.routineName, fresh, open, false);
      const at = this.nowIso();
      transaction(this.opts.db, () => {
        // The partial reply and "already reported" are one write: a restart never repeats it.
        if (reply) this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content: reply.content, taskId: task.id, now: at, speech: reply.speech });
        this.repo.updateStep(step.id, { input_json: JSON.stringify({ ...input, partialSentAt: at, reported: [...reported, ...fresh.map((c) => c.id)] }) }, at);
        this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'routine_partial', detail: `Deadline passed; replied with what was back. Still waiting on: ${open.map((c) => c.title).join('; ')}.`, now: at });
      });
      this.emit();
    }
    // Children nudge this step when they finish; this is only the deadline (or a slow recheck after it).
    const next = past ? new Date(now.getTime() + 6 * 3600_000) : new Date(deadlineAt);
    return { kind: 'waiting', watchId: 'routine-children', nextCheckAt: next.toISOString() };
  }

  /** One reply for a routine's newly finished children: model summary of agent results + code-written lines. */
  private async routineReply(task: TaskRow, name: string, fresh: TaskRow[], open: TaskRow[], followUp: boolean): Promise<{ content: string; speech: string } | null> {
    const constructOf = (c: TaskRow): 'Sera' | 'Seori' | null => (c.kind === 'instinct_task' ? 'Sera' : c.kind === 'muse_task' ? 'Seori' : null);
    const outputOf = (c: TaskRow) => (c.output_json ? (JSON.parse(c.output_json) as Record<string, unknown>) : {});
    const agents = fresh.filter((c) => constructOf(c) !== null);
    const missing = [...new Set(open.map(constructOf).filter((x): x is 'Sera' | 'Seori' => x !== null))];
    const openDesktop = open.filter((c) => constructOf(c) === null);
    const desktop = fresh
      .filter((c) => constructOf(c) === null)
      .flatMap((c) => {
        const out = outputOf(c);
        if (c.status === 'succeeded') return isOpened(out) ? [] : [this.completionMessage(c, out)];
        return [`${c.title}: ${c.status === 'failed' ? `failed — ${c.status_reason ?? 'unknown reason'}` : 'cancelled'}.`];
      });
    const evidence = agents.map((c) => {
      const out = outputOf(c);
      if (c.status === 'succeeded') return `✓ Verified by Somi: ${String(out.museTaskId ?? '')} · row ${String(out.row ?? '?')}${out.completedAt ? ` · completed_at ${String(out.completedAt)}` : ''}`;
      return `✗ ${constructOf(c)}: ${c.status} (verified)${c.status_reason ? `: ${c.status_reason.slice(0, 200)}` : ''}`;
    });
    const waitingOn = [...missing, ...openDesktop.map((c) => c.title)];
    const missingLine = waitingOn.length ? `Still waiting on ${waitingOn.join(' and ')}. I'll follow up when ${waitingOn.length === 1 && missing.length ? 'she answers' : 'they finish'}.` : null;
    if (agents.length === 0 && desktop.length === 0 && !missingLine) return null; // a desktop-only routine that opened everything (D-064)

    const input: SummaryInput = {
      routine: name,
      followUp,
      missing,
      sections: agents.map((c) => ({
        construct: constructOf(c)!,
        outcome: c.status === 'succeeded' ? 'completed' : c.status === 'failed' ? 'failed' : 'cancelled',
        result: c.status === 'succeeded' ? String(outputOf(c).result ?? '') : (c.status_reason ?? 'no reason recorded'),
      })),
    };
    let text: string | null = null;
    if (agents.length) {
      try {
        text = await this.provider.summarize(input, { replyLanguage: this.replyLang(), modelAllowed: () => this.modelBlockedReason(task.id), recordUsage: (purpose, outcome, usage) => this.recordUsage(task.id, purpose, outcome, usage) });
      } catch {
        text = null; // keep the code-written reply
      }
    }
    const head = followUp ? `Follow-up for "${name}":` : `"${name}":`;
    const fallback = input.sections.map((s) =>
      s.outcome === 'completed' ? `${s.construct === 'Sera' ? 'Sera (Instinct)' : 'Seori (Muse)'} — result (untrusted text):\n${s.result}` : `${s.construct}: ${s.outcome} — ${s.result}`,
    );
    const body = text ?? [head, ...fallback].join('\n\n');
    const content = [body, ...desktop, missingLine, evidence.join('\n')].filter((x): x is string => !!x).join('\n\n');
    const speech =
      text ?? (missing.length ? `Part of "${name}" is back; still waiting on ${missing.join(' and ')}. The details are in chat.` : `"${name}" is ${followUp ? 'all back' : 'done'}. The details are in chat.`);
    return { content, speech };
  }

  /** A child finished or was cancelled: its routine's parent step runs now. */
  private nudgeParent(child: TaskRow, now: string): void {
    if (!child.parent_task_id) return;
    const fan = this.repo.stepsFor(child.parent_task_id).find((s) => s.capability === ROUTINE_FAN_IN && (s.status === 'waiting' || s.status === 'pending'));
    if (fan) this.repo.updateStep(fan.id, { run_after: now }, now);
  }

  /**
   * One user turn. Fixed commands (connection tests, invalid bridge phrases)
   * never need the model. Everything else goes to the provider; if the model
   * isn't available (no key, demo, budget), the deterministic planner answers,
   * so fixed commands like "Ask Sera to …" keep working.
   */
  private async planTurn(text: string, history: PlanContext['history'], voiceTurn = false): Promise<TurnPlan> {
    const parsed = parseBridgeIntent(text);
    const fixedOnly = parsed !== null && parsed.intent.kind !== 'general';
    if (this.provider.kind === 'claude' && !fixedOnly) {
      const turn = await this.provider.plan(this.planContext(text, history, voiceTurn));
      if (!turn.unavailable) return turn;
      const fallback = fromPlan(await this.plan(text));
      // Over budget and not a command the deterministic planner knows: explain the pause.
      if (turn.unavailable === 'budget' && fallback.tasks.length === 0 && !parsed) return { reply: turn.reply, tasks: [] };
      return fallback;
    }
    return fromPlan(await this.plan(text));
  }

  /**
   * Drops planned Sera/Seori requests that repeat one still open for the same
   * construct (D-072): no second row or doorbell. "Check again" still sends one.
   */
  private withoutDuplicates(turn: TurnPlan, userText: string): { turn: TurnPlan; already: TaskRow[] } {
    if (turn.tasks.length === 0 || asksAgain(userText)) return { turn, already: [] };
    const open = this.repo.openAgentTasks();
    if (open.length === 0) return { turn, already: [] };
    const tasks: TaskPlan[] = [];
    const dropped: TaskPlan[] = [];
    const already: TaskRow[] = [];
    for (const plan of turn.tasks) {
      const instruction = scopeInstruction(plan.steps[0]?.input);
      const match = instruction ? open.find((t) => t.kind === plan.taskKind && sameRequest(instruction, scopeInstruction(this.firstStepInput(t.id)) ?? '')) : undefined;
      if (match) {
        dropped.push(plan);
        if (!already.includes(match)) already.push(match);
      } else tasks.push(plan);
    }
    if (already.length === 0) return { turn, already: [] };
    const lines = already.map(
      (t) => `${constructName(t)} is already working on that ("${t.title.replace(/^(?:Sera|Muse|Seori):\s*/, '')}", ${plainStatus(t)}). I didn't send her a second request.`,
    );
    // Everything was a repeat: the model's "I'll ask again" would be false, so code writes the reply.
    if (tasks.length === 0) return { turn: { ...turn, tasks, reply: `${lines.join('\n')} Say "check again" if you want a new lookup.` }, already };
    const kept = turn.reply
      .split('\n')
      .filter((l) => !dropped.some((p) => l.startsWith(`• ${p.title}:`)))
      .join('\n');
    return { turn: { ...turn, tasks, reply: `${kept}\n${lines.join('\n')}` }, already };
  }

  private firstStepInput(taskId: string): unknown {
    const first = this.repo.stepsFor(taskId)[0];
    return first ? (JSON.parse(first.input_json) as unknown) : null;
  }

  /** What's already running, for the planner's note (titles and plain status only). */
  private runningForPlanner(): string[] {
    return this.repo
      .openAgentTasks()
      .slice(0, 5)
      .map((t) => `${t.title} (${plainStatus(t)})`);
  }

  /** The reply language for a model call (D-076). fixed: locked, or a voice turn (Speech to Text decided). */
  private replyLang(voiceTurn = false): ReplyLanguage {
    const l = this.repo.getPreferences().language;
    return { code: replyLanguage(l), fixed: l.lock !== null || voiceTurn };
  }

  /** Applies a language decision; a change is saved and noted in the activity log. */
  private setLanguage(decide: (l: LanguageSettings) => LanguageSettings, why: string): void {
    const before = this.repo.getPreferences().language;
    const after = decide(before);
    if (after.current === before.current && after.lock === before.lock) return;
    const now = this.nowIso();
    this.repo.setPreference('language', after, now);
    this.repo.logActivity({ kind: 'language', detail: `Replying in ${languageName(after.current)} now (${why}).`, now });
  }

  private planContext(text: string, history: PlanContext['history'], voiceTurn = false): PlanContext {
    return {
      replyLanguage: this.replyLang(voiceTurn),
      text,
      history,
      running: this.runningForPlanner(),
      prefs: this.repo.getPreferences(),
      now: this.opts.clock.now(),
      randomBytes: this.opts.randomBytes ?? cryptoRandomBytes,
      pacing: this.opts.pacing,
      bridgeReady: async () => (await this.opts.museReadiness?.()) ?? { ok: false as const, reason: 'Google connection status is unavailable.' },
      desktop: this.desktopPlanning(),
      modelAllowed: () => this.modelBlockedReason(null),
      recordUsage: (purpose, outcome, usage) => this.recordUsage(null, purpose, outcome, usage),
      focus: this.focus,
    };
  }

  private desktopPlanning(): DesktopPlanning {
    return { resolve: (req) => this.opts.desktop.resolve(req), preferredBrowser: this.repo.getPreferences().preferredBrowser };
  }

  /** Token use in the last 24 h (the budget window). */
  modelUsage(): { calls: number; inputTokens: number; outputTokens: number } {
    return this.repo.modelUsageSince(new Date(this.opts.clock.now().getTime() - 24 * 3600_000).toISOString());
  }

  /** null when a model call may be made; otherwise why not (SOMI_DESIGN.md §7 limits). */
  private modelBlockedReason(taskId: string | null): string | null {
    const budget = this.repo.getPreferences().modelDailyTokenBudget;
    const used = this.modelUsage();
    const total = used.inputTokens + used.outputTokens;
    if (total >= budget) {
      return `I've used my model budget (${total.toLocaleString('en-US')} of ${budget.toLocaleString('en-US')} tokens in the last 24 h), so I'm pausing free-form requests. Raise it in Settings → Model; fixed commands still work.`;
    }
    if (taskId && this.repo.modelCallsForTask(taskId) >= MAX_MODEL_CALLS_PER_TASK) return 'This task reached its model-call limit.';
    return null;
  }

  private recordUsage(taskId: string | null, purpose: 'plan' | 'phrase', outcome: string, usage: ModelUsage | undefined): void {
    this.repo.recordModelUsage({ taskId, purpose, outcome, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0, now: this.nowIso() });
  }

  /**
   * After an agent task finishes, re-phrase its chat message in Somi's voice.
   * The result goes to the model as delimited untrusted data; the reply only
   * ever replaces message text, so it can't create steps, grants or tasks.
   * The verified evidence line is always written by code.
   */
  /** Agent results are re-phrased by the model; their speech waits for that phrasing (M6). */
  private willPhrase(task: TaskRow): boolean {
    return this.provider.kind === 'claude' && (task.kind === 'muse_task' || task.kind === 'instinct_task');
  }

  /** Code-written speech for a finished task: never the agent's result text. */
  private completionSpeech(task: TaskRow, output: unknown): string {
    if (task.kind === COURSE_CALENDAR_KIND) {
      const o = z.object({ title: z.string(), mode: z.string(), demo: z.boolean() }).safeParse(output);
      if (o.success) return `${o.data.demo ? 'Demo: ' : ''}${o.data.mode === 'update' ? 'Updated' : 'Added'} "${o.data.title}" on your calendar.`;
    }
    if (task.kind === ROUTINE_KIND) return routineReplyOf(output)?.speech ?? `"${task.title}" is done. The details are in chat.`;
    if (task.kind === 'muse_connection_test') return 'The Muse connection test passed.';
    if (task.kind === 'instinct_connection_test') return 'The Instinct connection test passed.';
    if (task.kind === 'desktop') return 'Dry run: nothing was opened.';
    if (task.kind === 'demo_exam') return 'Demo task complete. The details are in chat.';
    return `"${task.title}" is done. The details are in chat.`;
  }

  private async phraseFinished(job: { taskId: string; messageId: string; outcome: 'completed' | 'failed' }): Promise<void> {
    if (this.provider.kind !== 'claude') return;
    const task = this.repo.getTask(job.taskId);
    if (!task || (task.kind !== 'muse_task' && task.kind !== 'instinct_task')) return;
    const fallbackSpeech = job.outcome === 'completed' ? this.completionSpeech(task, null) : failedSpeech(task.title);
    try {
      await this.phraseWith(task, job, fallbackSpeech);
    } catch (err) {
      this.repo.setMessageSpeech(job.messageId, fallbackSpeech);
      this.emit();
      throw err;
    }
  }

  private async phraseWith(task: TaskRow, job: { taskId: string; messageId: string; outcome: 'completed' | 'failed' }, fallbackSpeech: string): Promise<void> {
    const output = task.output_json ? (JSON.parse(task.output_json) as Record<string, unknown>) : {};
    const result = job.outcome === 'completed' ? String(output.result ?? '') : (task.status_reason ?? 'unknown reason');
    const text = await this.provider.phrase(
      { title: task.title, construct: task.kind === 'instinct_task' ? 'Sera' : 'Seori', outcome: job.outcome, result },
      { replyLanguage: this.replyLang(), modelAllowed: () => this.modelBlockedReason(task.id), recordUsage: (purpose, outcome, usage) => this.recordUsage(task.id, purpose, outcome, usage) },
    );
    if (!text) {
      // Keep the deterministic message; speak a code-written line, not the agent's text.
      this.repo.setMessageSpeech(job.messageId, fallbackSpeech);
      this.emit();
      return;
    }
    const evidence =
      job.outcome === 'completed'
        ? `✓ Verified by Somi: ${String(output.museTaskId ?? '')} · row ${String(output.row ?? '?')}${output.completedAt ? ` · completed_at ${String(output.completedAt)}` : ''}`
        : `✗ Failed (verified): ${task.status_reason ?? 'unknown reason'}`;
    this.repo.updateMessage(job.messageId, `${text}\n\n${evidence}`, text);
    this.emit();
  }

  private async plan(text: string): Promise<Plan> {
    const parsed = parseBridgeIntent(text);
    if (!parsed) return planDemoRequest(text, this.opts.clock.now(), this.opts.pacing ?? DEFAULT_PACING, this.desktopPlanning());
    const { agent, intent } = parsed;
    const label = agent === 'instinct' ? 'Instinct' : 'Muse';
    if (this.mode !== 'live') {
      return { kind: 'reply', reply: `The ${label} bridge only runs in live mode (Settings → Mode). Demo mode never contacts Google or ${label}.` };
    }
    if (intent.kind === 'invalid') return { kind: 'reply', reply: intent.reason };
    const settings = this.repo.getPreferences().muse;
    if (agent === 'instinct' ? !sheetSettingsComplete(settings) : !museSettingsComplete(settings)) {
      return {
        kind: 'reply',
        reply:
          agent === 'instinct'
            ? 'Instinct is not set up yet. In Settings → Muse bridge, set the spreadsheet and its tab (Instinct shares the sheet with Muse).'
            : 'Muse is not set up yet. In Settings → Muse bridge, set the spreadsheet, its tab, the Muse email address, and your Muse-verified email.',
      };
    }
    const ready = (await this.opts.museReadiness?.()) ?? { ok: false as const, reason: 'Google connection status is unavailable.' };
    if (!ready.ok) return { kind: 'reply', reply: `I can't prepare a ${label} task yet: ${ready.reason}` };
    const random = this.opts.randomBytes ?? cryptoRandomBytes;
    if (agent === 'instinct') {
      const doorbell = effectiveDoorbell(this.repo.getPreferences().instinct);
      return planInstinctTask(intent, settings as typeof settings & { spreadsheetId: string; sheetName: string }, this.opts.clock.now(), random, doorbell);
    }
    return planMuseTask(intent, settings as Parameters<typeof planMuseTask>[1], this.opts.clock.now(), random);
  }

  /**
   * Applies the user's answer to a waiting_user task. Only the choices offered
   * in the task's input request are accepted.
   */
  resolve(taskId: string, choice: string): void {
    const now = this.nowIso();
    const task = this.repo.getTask(taskId);
    if (!task) throw new Error('Unknown task');
    if (task.status !== 'waiting_user' || !task.input_request_json) throw new Error('This task is not waiting for your input.');
    const request = InputRequest.parse(JSON.parse(task.input_request_json));
    if (!request.choices.some((c) => c.id === choice)) throw new Error('That choice is not available for this task.');
    if (choice === 'cancel') return this.control(taskId, 'cancel');
    const step = this.repo.stepsFor(taskId).find((s) => s.status !== 'succeeded' && s.status !== 'skipped');
    if (!step) throw new Error('No pending step to resume.');
    const key = idempotencyKey(task.id, step.id, step.capability);

    transaction(this.opts.db, () => {
      switch (choice) {
        case 'approve': {
          if (step.capability === 'calendar_flow.approve') {
            // Approves exactly the previewed event: the grant names that event's own resource (D-046).
            const resource = request.data?.resource;
            if (!resource) throw new Error('The calendar preview is missing its resource.');
            this.repo.insertGrant({
              id: this.opts.ids('grant'), taskId, source: 'user_approval',
              toolScope: request.data?.demo === 'true' ? ['calendar.create_event'] : ['muse.create_row', 'muse.send_email'],
              resourceScope: resource, now,
            });
            break;
          }
          const scope = MuseScope.parse((JSON.parse(step.input_json) as { scope: unknown }).scope);
          this.repo.insertGrant({
            id: this.opts.ids('grant'), taskId, source: 'user_approval',
            // Instinct approvals cover the sheet row, plus one wake iMessage only when the automatic doorbell was approved.
            toolScope: approvalScopes(scope),
            resourceScope: museResourceScope(scope), now,
          });
          break;
        }
        case 'sent': {
          // The user reports sending the wake message themselves. This only starts polling.
          if (step.capability !== 'bridge.manual_wake' && step.capability !== 'bridge.send_imessage') throw new Error('There is no wake message waiting to be sent.');
          const input = JSON.parse(step.input_json) as Record<string, unknown>;
          this.repo.updateStep(step.id, { input_json: JSON.stringify({ ...input, sentAt: now, manual: true }) }, now);
          break;
        }
        case 'manual': {
          // After an uncertain iMessage: the user takes over with the manual doorbell. Somi sends nothing more.
          if (step.capability !== 'bridge.send_imessage') throw new Error('There is no automatic message to replace.');
          const effect = this.repo.getEffect(key);
          if (effect && effect.status !== 'confirmed') this.repo.setEffectStatus(key, effect.status, now, { reconciliation: 'user_switched_to_manual' });
          const input = JSON.parse(step.input_json) as Record<string, unknown>;
          this.repo.updateStep(step.id, { input_json: JSON.stringify({ ...input, manual: true }) }, now);
          break;
        }
        case 'confirm_done': {
          const effect = this.repo.getEffect(key);
          if (!effect || !['unknown', 'in_flight'].includes(effect.status)) throw new Error('There is no uncertain action to confirm.');
          const provider = step.capability === 'muse.send_email' ? 'gmail' : step.capability === 'bridge.send_imessage' ? 'imessage' : effect.provider;
          const receipt: ActionReceipt = { operationId: key, provider, externalId: 'confirmed-by-user', verifiedAt: now, mode: 'live' };
          this.repo.setEffectStatus(key, 'confirmed', now, {
            externalId: receipt.externalId, receipt, reconciliation: 'user_confirmed', output: { messageId: 'confirmed-by-user', sentAt: now },
          });
          break;
        }
        case 'retry': {
          const effect = this.repo.getEffect(key);
          if (effect && effect.status !== 'confirmed') this.repo.setEffectStatus(key, 'failed', now, { reconciliation: 'user_requested_retry' });
          break;
        }
        case 'all_day':
        case 'add_another':
        case 'update':
        case 'confirm_added': {
          // Course date → calendar answers: recorded on the step that asked, which then runs again.
          const field = { all_day: 'allDay', add_another: 'decision', update: 'decision', confirm_added: 'userConfirmed' }[choice];
          const value = choice === 'add_another' || choice === 'update' ? choice : true;
          const input = JSON.parse(step.input_json) as Record<string, unknown>;
          this.repo.updateStep(step.id, { input_json: JSON.stringify({ ...input, [field]: value }) }, now);
          break;
        }
        case 'recheck': {
          if (request.data?.fingerprint) {
            const input = JSON.parse(step.input_json) as Record<string, unknown>;
            this.repo.updateStep(step.id, { input_json: JSON.stringify({ ...input, ackFingerprint: request.data.fingerprint }) }, now);
          }
          break;
        }
      }
      this.repo.updateStep(step.id, { run_after: now, consecutive_failures: 0 }, now);
      this.repo.updateTask(taskId, { status: 'queued', status_reason: null, input_request_json: null }, now);
      this.repo.logActivity({ taskId, stepId: step.id, kind: 'user_input', detail: `${request.code}: ${choice}`, now });
    });
    this.emit();
    this.kick();
  }

  /**
   * Cancels a task and reports the real outcome: which external effects had
   * already happened (they are not undone) and which are uncertain. The
   * Cancel button and "cancel that task" share this text.
   */
  cancelWithOutcome(taskId: string): string {
    const task = this.repo.getTask(taskId);
    if (!task) return "Somi couldn't find that task.";
    if (TERMINAL.includes(task.status as TaskStatus)) return `"${task.title}" already ${task.status === 'succeeded' ? 'finished' : task.status}; nothing to cancel.`;
    this.control(taskId, 'cancel');
    const after = this.repo.getTask(taskId);
    if (after?.status !== 'cancelled') return `Somi could not cancel "${task.title}" (it is ${after?.status ?? 'gone'}).`;
    return after.status_reason ?? `Cancelled "${task.title}".`;
  }

  private cancellationReport(taskId: string, title: string): string {
    // A routine run reports its children's effects too.
    const effects = [taskId, ...this.repo.childTasks(taskId).map((c) => c.id)].flatMap((id) => this.repo.listEffectOutcomes(id));
    const done = effects.filter((e) => e.status === 'confirmed').map((e) => effectLabel(e.operation));
    const unsure = effects.filter((e) => e.status === 'unknown' || e.status === 'in_flight').map((e) => effectLabel(e.operation));
    const parts = [`Cancelled "${title.replace(/[.!?]+$/, '')}". No further steps will run.`];
    if (done.length) parts.push(`Already done and not undone: ${[...new Set(done)].join('; ')}.`);
    if (unsure.length) parts.push(`Might have gone out (unconfirmed): ${[...new Set(unsure)].join('; ')}.`);
    if (!done.length && !unsure.length) parts.push('Nothing had been sent yet.');
    return parts.join(' ');
  }

  control(taskId: string, action: ControlAction): void {
    const now = this.nowIso();
    const task = this.repo.getTask(taskId);
    if (!task) throw new Error('Unknown task');
    const target: TaskStatus = action === 'pause' ? 'paused' : action === 'resume' ? 'queued' : 'cancelled';
    if (action === 'resume' && task.status !== 'paused') throw new Error(`Cannot resume a ${task.status} task`);
    assertTransition(task.status, target);
    const cancelledChildren: string[] = [];
    transaction(this.opts.db, () => {
      const reason = action === 'pause' ? 'Paused by you.' : action === 'cancel' ? this.cancellationReport(taskId, task.title) : null;
      this.repo.updateTask(taskId, { status: target, input_request_json: null, status_reason: reason }, now);
      if (action === 'cancel') {
        this.repo.skipRemainingSteps(taskId, now);
        this.repo.closeWatches(taskId, 'cancelled', now);
        // Cancelling a routine run cancels its unfinished children (finished ones and sent rows stay as they are).
        for (const child of this.repo.childTasks(taskId)) {
          if (TERMINAL.includes(child.status)) continue;
          this.repo.updateTask(child.id, { status: 'cancelled', input_request_json: null, status_reason: this.cancellationReport(child.id, child.title) }, now);
          this.repo.skipRemainingSteps(child.id, now);
          this.repo.closeWatches(child.id, 'cancelled', now);
          this.repo.logActivity({ taskId: child.id, kind: 'cancel', detail: `${child.status} → cancelled (with its routine)`, now });
          cancelledChildren.push(child.id);
        }
        this.nudgeParent(task, now);
      }
      this.repo.logActivity({ taskId, kind: action, detail: `${task.status} → ${target}`, now });
    });
    if (action === 'cancel') for (const id of [taskId, ...cancelledChildren]) this.aborts.get(id)?.abort();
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
    this.opts.onPreferencesChanged?.();
    return this.repo.getPreferences();
  }

  snapshot(): RuntimeSnapshot {
    const tasks = this.repo.listTasks();
    return {
      mode: this.mode,
      messages: this.repo.listMessages(),
      tasks,
      preferences: this.repo.getPreferences(),
      connections: typeof this.opts.connections === 'function' ? this.opts.connections(this.mode, this.repo.getPreferences()) : this.opts.connections,
      characterState: deriveCharacterState(tasks, this.planning),
      modelUsage: { provider: this.provider.kind, ...this.modelUsage() },
      focus: this.focus.view(),
      ...(this.opts.extraSnapshot?.() ?? {}),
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
    const phrase = this.applyResult(step.id, result);
    if (phrase) await this.phraseFinished(phrase);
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
    if (typeof input.scopeFrom === 'string') {
      // Seori's calendar steps: scope and grant resource come from the approval step, built from validated fields only.
      const src = z.object({ museScope: z.unknown(), resource: z.string() }).safeParse(upstream[input.scopeFrom]);
      if (!src.success || !src.data.museScope) return { kind: 'failed', code: 'invalid_input', retryable: false, message: 'The approved calendar step is missing.' };
      input.scope = src.data.museScope;
      input.grantResource = src.data.resource;
    }

    switch (step.capability) {
      case ROUTINE_FAN_IN:
        return this.routineFanIn(task, step, input);
      case 'calendar_flow.validate':
        return this.calendarValidate(task, input, upstream);
      case 'calendar_flow.check_duplicate':
        return this.calendarCheckDuplicate(task, input, upstream);
      case 'calendar_flow.approve':
        return this.calendarApprove(task, input, upstream);
      case 'calendar_flow.verify_event':
        return this.calendarVerify(task, input, upstream);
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
      case 'muse.approve_dispatch': {
        if (this.mode !== 'live') return { kind: 'failed', code: 'demo_mode', retryable: false, message: 'Bridge tasks need live mode.' };
        const scope = MuseScope.safeParse(input.scope);
        if (!scope.success) return { kind: 'failed', code: 'invalid_input', retryable: false, message: 'Invalid bridge task scope.' };
        const money = scope.data.money;
        const grant = checkGrant(this.opts.db, task.id, 'muse.create_row', this.opts.clock.now(), undefined, { userApprovalOnly: money !== undefined });
        if (grant.ok) return { kind: 'completed', output: { approvedAt: this.nowIso(), grantIds: grant.grantIds }, receipts: [] };
        if (money) {
          // Money actions always ask (D-075): "Ask before: never" and policy grants don't apply.
          const sc = scope.data;
          const who = sc.agent === 'instinct' ? 'Sera (Instinct)' : 'Seori (Muse)';
          return {
            kind: 'needs_input',
            code: 'approval',
            fields: ['approval'],
            data: { agent: sc.agent, money: 'true', ...(money.amount ? { amount: money.amount } : {}), ...(money.destination ? { destination: money.destination } : {}) },
            reason:
              `${moneyCardLine(money)} Approve to add row ${sc.museTaskId} for ${who} to "${sc.sheetName}"` +
              `${sc.agent === 'instinct' ? (sc.imessageTo ? ` and send ${sc.imessageTo} one wake iMessage` : '') : ` and email ${sc.museEmail}`}. ` +
              `If the send can't be confirmed, Somi asks you and never resends on its own. Task: ${sc.instruction}`,
          };
        }
        if (this.repo.getPreferences().askBefore === 'never') {
          // Never-ask mode (D-051): record the same grant an approval would, with a source that says why.
          const now = this.nowIso();
          const id = this.opts.ids('grant');
          this.repo.insertGrant({ id, taskId: task.id, source: 'policy:never_ask', toolScope: approvalScopes(scope.data), resourceScope: museResourceScope(scope.data), now });
          this.repo.logActivity({ taskId: task.id, kind: 'policy', detail: 'Ran without asking: "Ask before: never" is on (policy:never_ask).', now });
          return { kind: 'completed', output: { approvedAt: now, grantIds: [id] }, receipts: [] };
        }
        const sc = scope.data;
        if (sc.agent === 'instinct' && sc.imessageTo) {
          return {
            kind: 'needs_input',
            code: 'approval',
            fields: ['approval'],
            data: { agent: 'instinct', doorbell: 'imessage' },
            reason:
              `Approve to add row ${sc.museTaskId} (assigned to instinct) to "${sc.sheetName}", then send ${sc.imessageTo} one iMessage from your Messages account ` +
              `on this Mac. The message contains only the task ID and the row link. If the send can't be confirmed, Somi asks you and never resends on its own. ` +
              `The row also tells Instinct to act only while the row is pending, to report a Duo wait as needs_input, and never to write passwords or Duo codes. ` +
              `Task: ${sc.instruction}`,
          };
        }
        if (sc.agent === 'instinct') {
          return {
            kind: 'needs_input',
            code: 'approval',
            fields: ['approval'],
            data: { agent: 'instinct' },
            reason:
              `Approve to add row ${sc.museTaskId} (assigned to instinct) to "${sc.sheetName}". Somi will then show you a message to send Instinct yourself; ` +
              `Somi sends nothing to Instinct. The row also tells Instinct to act only while the row is pending, to report a Duo wait as needs_input, ` +
              `and never to write passwords or Duo codes. Task: ${sc.instruction}`,
          };
        }
        return {
          kind: 'needs_input',
          code: 'approval',
          fields: ['approval'],
          reason:
            `Approve to add row ${sc.museTaskId} (assigned to muse) to "${sc.sheetName}" and email ${sc.museEmail} from ${sc.senderEmail}. ` +
            `Instruction: ${sc.instruction}`,
        };
      }
      case 'bridge.send_imessage':
        // The automatic doorbell runs through the adapter and effect journal, unless the user took over manually.
        if (input.manual === true) return this.manualWake(input, upstream);
        break;
      case 'bridge.manual_wake':
        return this.manualWake(input, upstream);
      case 'desktop.focus_rule': {
        // Applied by code through the same path as Settings; the session lock is checked again here (D-074).
        const op = FocusOp.safeParse(input.op);
        if (!op.success) return { kind: 'failed', code: 'invalid_input', retryable: false, message: 'Rejected focus rule.' };
        const res = this.focus.apply(op.data);
        return res.ok ? { kind: 'completed', output: { detail: res.message, dryRun: false }, receipts: [] } : { kind: 'failed', code: 'focus_refused', retryable: false, message: res.error };
      }
      case 'desktop.open_url':
      case 'desktop.open_app':
      case 'desktop.open_private':
      case 'desktop.open_url_in':
      case 'desktop.play_spotify': {
        const req = DesktopRequest.safeParse(desktopRequestFor(step.capability, input));
        if (!req.success) return { kind: 'failed', code: 'invalid_input', retryable: false, message: 'Rejected desktop request.' };
        const res = await this.opts.desktop.execute(req.data);
        if (req.data.tool === 'open_private' && req.data.url !== null) {
          // Private means no history: once it ran, the address leaves Somi's database too (D-060).
          this.repo.updateStep(step.id, { input_json: JSON.stringify({ ...input, url: null }) }, this.nowIso());
        }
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
    } else if (step.capability.startsWith('muse.') || step.capability === 'bridge.send_imessage') {
      jobInput = { ...input, upstream };
    }

    const key = idempotencyKey(task.id, step.id, step.capability);
    const isWrite = adapter.writeCapabilities.includes(step.capability);
    let grantIds: string[] = [];
    if (isWrite) {
      // Revalidated on every attempt, including after restart.
      const grant = checkGrant(this.opts.db, task.id, step.capability, this.opts.clock.now(), typeof input.grantResource === 'string' ? input.grantResource : undefined);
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

  // ---------------------------------------------------------------------------
  // Course date → calendar (D-046): code-owned checks between Sera and Seori
  // ---------------------------------------------------------------------------

  private calendarValidate(task: TaskRow, input: Record<string, unknown>, upstream: Record<string, unknown>): AgentResult {
    const course = String(input.course ?? '');
    const item = String(input.item ?? '');
    if (task.connection_mode === 'demo') {
      const exam = ExamDetails.safeParse(upstream['academic.extract_exam_details']);
      if (!exam.success) return { kind: 'needs_input', code: 'course_date_invalid', reason: 'The fixture returned no exam details.', fields: ['date'] };
      const e = exam.data;
      const ev = e.evidence[0];
      const validated: ValidatedDate = {
        details: e,
        date: e.start.slice(0, 10),
        start: e.start.slice(11, 16),
        end: e.end ? e.end.slice(11, 16) : null,
        timeZone: e.timeZone,
        timeZoneFromPreference: false,
        location: e.location ?? null,
        locationDropped: false,
        source: ev?.sourceUrl ?? ev?.sourceId ?? 'fixture',
        quote: ev?.excerpt ?? '',
        authorRole: ev?.authority ?? 'unknown',
        checkedAt: ev?.observedAt ?? this.nowIso(),
      };
      return { kind: 'completed', receipts: [], output: { validated, allDay: false } };
    }
    const sera = z.object({ result: z.string() }).safeParse(upstream['muse.await_result']);
    if (!sera.success) return { kind: 'failed', code: 'missing_result', retryable: false, message: "Sera's result was not recorded." };
    const raw = sera.data.result.slice(0, 1500);
    const parsed = parseAnswerLine(sera.data.result, {
      course,
      item,
      taskStartedAt: task.created_at,
      now: this.opts.clock.now(),
      defaultTimeZone: this.repo.getPreferences().timeZone,
    });
    if (!parsed.ok) {
      return {
        kind: 'needs_input',
        code: 'course_date_invalid',
        fields: ['date'],
        data: { raw },
        reason: `Sera's answer didn't pass Somi's checks, so nothing will be added. ${parsed.problems.join(' ')} Her raw answer is below, as untrusted text. Somi won't guess.`,
      };
    }
    const v = parsed.value;
    if (v.start === null && input.allDay !== true) {
      return {
        kind: 'needs_input',
        code: 'start_unknown',
        fields: ['start'],
        data: { raw },
        reason: `Sera found ${course} ${item} on ${v.date}, but the source gives no start time. Add it as an all-day event, or cancel?`,
      };
    }
    return { kind: 'completed', receipts: [], output: { validated: v, allDay: v.start === null } };
  }

  private validatedFrom(upstream: Record<string, unknown>): { v: ValidatedDate; allDay: boolean } | null {
    const out = upstream['calendar_flow.validate'] as { validated?: ValidatedDate; allDay?: boolean } | undefined;
    return out?.validated ? { v: out.validated, allDay: out.allDay === true } : null;
  }

  private calendarCheckDuplicate(task: TaskRow, input: Record<string, unknown>, upstream: Record<string, unknown>): AgentResult {
    const got = this.validatedFrom(upstream);
    if (!got) return { kind: 'failed', code: 'missing_result', retryable: false, message: 'No validated date to check.' };
    const course = String(input.course ?? '');
    const item = String(input.item ?? '');
    const mode = task.connection_mode === 'demo' ? 'demo' : 'live';
    const existing = this.repo.getCalendarWorkflow(mode, workflowKey(course), workflowKey(item));
    if (!existing || existing.last_task_id === task.id) return { kind: 'completed', receipts: [], output: { mode: 'create', originalTaskId: null, asked: false } };
    if (input.decision === 'add_another') return { kind: 'completed', receipts: [], output: { mode: 'create', originalTaskId: null, asked: true } };
    if (input.decision === 'update') return { kind: 'completed', receipts: [], output: { mode: 'update', originalTaskId: existing.event_task_id, asked: true } };
    const when = (date: string, start: string | null) => `${date} ${start ?? '(all day)'}`;
    const same = existing.date === got.v.date && (existing.start ?? null) === (got.allDay ? null : got.v.start);
    if (same) {
      return {
        kind: 'needs_input',
        code: 'duplicate',
        fields: ['duplicate'],
        data: { existingLink: existing.event_link ?? '' },
        reason: `${course} ${item} is already on your calendar for ${when(existing.date, existing.start)}${existing.event_link ? `: ${existing.event_link}` : ''}. Add another event anyway?`,
      };
    }
    return {
      kind: 'needs_input',
      code: 'date_changed',
      fields: ['duplicate'],
      data: { existingLink: existing.event_link ?? '' },
      reason: `Somi added ${course} ${item} for ${when(existing.date, existing.start)}, but Sera now reports ${when(got.v.date, got.allDay ? null : got.v.start)}. Have Seori update that event (no new one is created)?`,
    };
  }

  private calendarApprove(task: TaskRow, input: Record<string, unknown>, upstream: Record<string, unknown>): AgentResult {
    const got = this.validatedFrom(upstream);
    const dup = z.object({ mode: z.enum(['create', 'update']), originalTaskId: z.string().nullable(), asked: z.boolean() }).safeParse(upstream['calendar_flow.check_duplicate']);
    if (!got || !dup.success) return { kind: 'failed', code: 'missing_result', retryable: false, message: 'Validation results are missing.' };
    const { v, allDay } = got;
    const prefs = this.repo.getPreferences();
    const demo = task.connection_mode === 'demo';
    const named = typeof input.calendar === 'string' ? input.calendar : null;
    const calendar = named ?? prefs.calendarName ?? (demo ? 'Demo calendar (simulated)' : 'your primary calendar');
    const title = `${String(input.course ?? '')} ${String(input.item ?? '')}`.trim();
    const start = allDay ? null : v.start;

    let museScope: MuseScope | null = null;
    let resource = 'demo-calendar';
    if (!demo) {
      const s = prefs.muse;
      if (!museSettingsComplete(s)) return { kind: 'needs_input', code: 'config_changed', fields: ['muse'], reason: "Seori (Muse) isn't set up, so the event can't be added. Set up Settings → Muse bridge, then start again." };
      // Stable across retries and restarts: derived from this task, never random.
      const museTaskId = newMuseTaskId(new Date(task.created_at), () => createHash('sha256').update(`${task.id}:seori`).digest().subarray(0, 8));
      const instruction = seoriInstruction({
        museTaskId, mode: dup.data.mode, originalTaskId: dup.data.originalTaskId, calendar, title, date: v.date, start, timeZone: v.timeZone,
        location: v.location, source: v.source, quote: v.quote, endKnown: v.end !== null, end: v.end,
      });
      museScope = {
        agent: 'muse', museTaskId, kind: 'general', instruction, spreadsheetId: s.spreadsheetId, sheetName: s.sheetName,
        museEmail: s.museEmail, senderEmail: s.senderEmail, pollIntervalSec: s.pollIntervalSec, expiryHours: s.expiryHours,
      };
      resource = `calendar:${museTaskId}`;
    }
    const preview = {
      title, date: v.date, start: start ?? 'all day', end: start && v.end ? v.end : start ? 'not announced' : '—', timeZone: v.timeZone, calendar,
      location: v.location ?? '', source: v.source, authorRole: v.authorRole, quote: v.quote, mode: dup.data.mode,
    };
    const output = { museScope, resource, ...preview };
    const writeCap = demo ? 'calendar.create_event' : 'muse.create_row';
    if (checkGrant(this.opts.db, task.id, writeCap, this.opts.clock.now(), resource).ok) return { kind: 'completed', receipts: [], output };

    // AUTO + NOTIFY only when every fact is settled and the calendar is the one the user saved (D-042, D-046).
    const auto =
      calendarMatches(prefs.calendarName, named) &&
      (v.authorRole === 'instructor' || v.authorRole === 'ta') &&
      start !== null &&
      dup.data.mode === 'create' &&
      !dup.data.asked &&
      prefs.askBefore === 'important';
    const neverAsk = prefs.askBefore === 'never';
    if (auto || neverAsk) {
      const now = this.nowIso();
      const source = neverAsk ? 'policy:never_ask' : 'policy:auto_notify';
      this.repo.insertGrant({ id: this.opts.ids('grant'), taskId: task.id, source, toolScope: demo ? ['calendar.create_event'] : ['muse.create_row', 'muse.send_email'], resourceScope: resource, now });
      this.repo.logActivity({
        taskId: task.id,
        kind: 'policy',
        detail: neverAsk
          ? 'Adds the event without asking: "Ask before: never" is on (policy:never_ask).'
          : 'Adds the event without asking (policy:auto_notify): saved calendar, instructor/TA source, known start.',
        now,
      });
      return { kind: 'completed', receipts: [], output };
    }
    const data: Record<string, string> = { ...Object.fromEntries(Object.entries(preview).map(([k, val]) => [k, String(val)])), resource, demo: String(demo) };
    return {
      kind: 'needs_input',
      code: 'calendar_approval',
      fields: ['approval'],
      data,
      reason: `Approve to have ${demo ? 'the simulated calendar' : 'Seori'} ${dup.data.mode === 'update' ? 'update' : 'add'} "${title}" on ${v.date}${start ? ` at ${start}` : ' (all day)'} (${v.timeZone}) in "${calendar}". Source: ${v.source} (${v.authorRole}).`,
    };
  }

  private calendarVerify(task: TaskRow, input: Record<string, unknown>, upstream: Record<string, unknown>): AgentResult {
    const got = this.validatedFrom(upstream);
    const approved = upstream['calendar_flow.approve'] as { museScope?: MuseScope | null; calendar?: string } | undefined;
    const dup = upstream['calendar_flow.check_duplicate'] as { mode?: 'create' | 'update'; originalTaskId?: string | null } | undefined;
    if (!got || !approved) return { kind: 'failed', code: 'missing_result', retryable: false, message: 'Earlier workflow results are missing.' };
    const demo = task.connection_mode === 'demo';
    let eventLink: string | null;
    if (demo) {
      const made = z.object({ externalId: z.string() }).safeParse(upstream['calendar.create_event']);
      eventLink = made.success ? `demo-event:${made.data.externalId}` : null;
    } else {
      const seori = z.object({ result: z.string() }).safeParse(upstream['muse.await_result']);
      const result = seori.success ? seori.data.result : '';
      eventLink = findEventLink(result);
      if (!eventLink && input.userConfirmed !== true) {
        // Never re-dispatched: the user checks their calendar.
        return {
          kind: 'needs_input',
          code: 'check_calendar',
          fields: ['event_link'],
          data: { raw: result.slice(0, 1500) },
          reason: "Seori finished, but her result has no Google Calendar event link, so Somi can't verify the event. Check your calendar. Somi won't ask Seori again on its own.",
        };
      }
    }
    const course = String(input.course ?? '');
    const item = String(input.item ?? '');
    const start = got.allDay ? null : got.v.start;
    const eventTaskId = dup?.mode === 'update' && dup.originalTaskId ? dup.originalTaskId : (approved.museScope?.museTaskId ?? task.id);
    this.repo.upsertCalendarWorkflow({
      mode: demo ? 'demo' : 'live', course_key: workflowKey(course), item_key: workflowKey(item), course, item, event_task_id: eventTaskId,
      event_link: eventLink, date: got.v.date, start, time_zone: got.v.timeZone, calendar: approved.calendar ?? null, last_task_id: task.id, updated_at: this.nowIso(),
    });
    return {
      kind: 'completed',
      receipts: [],
      output: {
        course, item, title: `${course} ${item}`, date: got.v.date, start, startIso: got.v.details.start, endIso: got.v.details.end ?? null, allDay: got.allDay,
        timeZone: got.v.timeZone, calendar: approved.calendar ?? null, eventLink, userConfirmed: !eventLink, source: got.v.source,
        authorRole: got.v.authorRole, mode: dup?.mode ?? 'create', demo, endAnnounced: got.v.end !== null,
      },
    };
  }

  /** Manual doorbell: Somi shows the wake message; the user sends it and says so. Never repeated automatically. */
  private manualWake(input: Record<string, unknown>, upstream: Record<string, unknown>): AgentResult {
    if (this.mode !== 'live') return { kind: 'failed', code: 'demo_mode', retryable: false, message: 'Bridge tasks need live mode.' };
    const scope = MuseScope.safeParse(input.scope);
    const created = CreateRowOutput.safeParse(upstream['muse.create_row']);
    if (!scope.success || !created.success) return { kind: 'failed', code: 'invalid_input', retryable: false, message: 'The task row was not recorded.' };
    const wakeMessage = instinctWakeMessage(scope.data.museTaskId, created.data.sheetUrl);
    if (typeof input.sentAt === 'string') {
      return { kind: 'completed', output: { sentAt: input.sentAt, wakeMessage, confirmedBy: 'user' }, receipts: [] };
    }
    return {
      kind: 'needs_input',
      code: 'manual_wake',
      fields: ['manual_wake'],
      data: { wakeMessage },
      reason: `Row ${created.data.row} is in the sheet. Send Instinct this message yourself (for example by iMessage), then choose “I sent it”. Somi does not send it and will not check the row until you do.`,
    };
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
      const stored = existing.output_json ? (JSON.parse(existing.output_json) as unknown) : { externalId: existing.external_id, reused: true };
      return { kind: 'completed', output: stored, receipts: [ActionReceipt.parse(JSON.parse(existing.receipt_json))] };
    }
    if (existing && (existing.status === 'in_flight' || existing.status === 'unknown')) {
      const rec = await adapter.reconcile(key, job);
      this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'reconcile', detail: `Reconciled uncertain ${job.capability}: ${rec.status}`, now: now() });
      if (rec.status === 'confirmed' && rec.receipt) {
        const receipt = ActionReceipt.parse(rec.receipt);
        const output = rec.output ?? { externalId: receipt.externalId, reconciled: true };
        this.repo.setEffectStatus(key, 'confirmed', now(), { externalId: receipt.externalId, receipt, reconciliation: 'confirmed_by_reconcile', output });
        return { kind: 'completed', output, receipts: [receipt] };
      }
      if (rec.status === 'unknown') {
        this.repo.setEffectStatus(key, 'unknown', now(), { reconciliation: 'unknown' });
        return { kind: 'needs_input', code: 'review', reason: uncertainMessage(job.capability), fields: ['review'] };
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
        return { kind: 'needs_input', code: 'review', reason: 'The adapter reported success without a receipt.', fields: ['review'] };
      }
      this.repo.setEffectStatus(key, 'confirmed', now(), { externalId: receipt.externalId, receipt, output: result.output });
    } else if (result.kind === 'failed') {
      this.repo.setEffectStatus(key, 'failed', now());
    } else {
      this.repo.setEffectStatus(key, 'prepared', now()); // nothing was sent
    }
    return result;
  }

  /** Records a step's result. Returns the finished task's message to re-phrase, if any. */
  private applyResult(stepId: string, result: AgentResult): { taskId: string; messageId: string; outcome: 'completed' | 'failed' } | null {
    const now = this.nowIso();
    const step = this.repo.getStep(stepId);
    if (!step) return null;
    const task = this.repo.getTask(step.task_id);
    if (!task) return null;
    const maxAttempts = this.opts.maxAttempts ?? 3;
    let phrase: { taskId: string; messageId: string; outcome: 'completed' | 'failed' } | null = null;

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
          this.repo.updateStep(step.id, { status: 'succeeded', output_json: JSON.stringify(result.output), consecutive_failures: 0 }, now);
          this.repo.closeWatches(task.id, 'completed', now);
          const note = z.object({ activityNote: z.string().max(300) }).safeParse(result.output);
          if (note.success) this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'result_read', detail: note.data.activityNote, now });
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
            // A routine's child doesn't reply on its own: its parent replies once for all of them (D-070).
            this.nudgeParent(task, now);
            const silent = task.parent_task_id !== null || (task.kind === ROUTINE_KIND && routineReplyOf(output) === null);
            // An app or page that opened is its own confirmation: the reply already said "Opening …",
            // so no second message or speech (D-064). A dry run still says nothing was opened.
            if (!silent && !(task.kind === 'desktop' && isOpened(output))) {
              const messageId = this.opts.ids('msg');
              this.repo.insertMessage({ id: messageId, role: 'somi', content: this.completionMessage(task, output), taskId: task.id, now, speech: this.willPhrase(task) ? null : this.completionSpeech(task, output) });
              phrase = { taskId: task.id, messageId, outcome: 'completed' };
            }
          }
          this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'step_succeeded', detail: step.capability, now });
          break;
        }
        case 'waiting': {
          this.repo.updateStep(step.id, { status: 'waiting', run_after: result.nextCheckAt, consecutive_failures: 0 }, now);
          this.repo.upsertWatch({ id: `${task.id}:${result.watchId}`, taskId: task.id, stepId: step.id, externalRef: result.watchId, nextCheckAt: result.nextCheckAt, now });
          if (!paused) this.repo.updateTask(task.id, { status: 'waiting_external', next_check_at: result.nextCheckAt, last_check_at: now }, now);
          this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'waiting', detail: `Next check ${result.nextCheckAt}`, now });
          break;
        }
        case 'needs_input': {
          this.setWaitingUser(task, step, result.code ?? 'input', result.reason, result.data, paused, now);
          break;
        }
        case 'failed': {
          const failures = step.consecutive_failures + 1;
          if (result.retryable && failures < maxAttempts) {
            const backoff = 1000 * 2 ** Math.max(0, failures - 1);
            this.repo.updateStep(step.id, { status: 'pending', consecutive_failures: failures, run_after: new Date(this.opts.clock.now().getTime() + backoff).toISOString() }, now);
            if (!paused) this.repo.updateTask(task.id, { status: 'running', status_reason: `Retrying: ${result.message}` }, now);
            this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'retry_scheduled', detail: `${result.code}: ${result.message}`, now });
          } else if (this.hasUncertainEffect(task.id, step)) {
            // Never fail (or retry) past an effect whose outcome is unknown.
            this.setWaitingUser(task, step, 'review', `${uncertainMessage(step.capability)} (last error: ${result.message})`, undefined, paused, now);
          } else {
            this.repo.updateStep(step.id, { status: 'failed', consecutive_failures: failures }, now);
            this.repo.skipRemainingSteps(task.id, now);
            this.repo.closeWatches(task.id, 'cancelled', now);
            this.repo.updateTask(task.id, { status: 'failed', status_reason: result.message }, now);
            this.nudgeParent(task, now);
            if (task.parent_task_id === null) {
              const messageId = this.opts.ids('msg');
              this.repo.insertMessage({ id: messageId, role: 'somi', content: `"${task.title}" failed: ${result.message}`, taskId: task.id, now, speech: this.willPhrase(task) ? null : failedSpeech(task.title) });
              phrase = { taskId: task.id, messageId, outcome: 'failed' };
            }
            this.repo.logActivity({ taskId: task.id, stepId: step.id, kind: 'step_failed', detail: `${result.code}: ${result.message}`, now });
          }
          break;
        }
      }
    });
    return phrase;
  }

  private setWaitingUser(task: TaskRow, step: StepRow, code: string, reason: string, data: Record<string, string> | undefined, paused: boolean, now: string): void {
    this.repo.updateStep(step.id, { status: 'pending', run_after: null, consecutive_failures: 0 }, now);
    const request: InputRequest = { code, message: reason, choices: choicesFor(code, step.capability, data), ...(data ? { data } : {}) };
    if (!paused) {
      this.repo.updateTask(task.id, { status: 'waiting_user', status_reason: reason, input_request_json: JSON.stringify(request) }, now);
    }
    this.repo.insertMessage({ id: this.opts.ids('msg'), role: 'somi', content: `"${task.title}" needs your input: ${reason}`, taskId: task.id, now, speech: `"${task.title}" needs you. The details are in chat.` });
  }

  private hasUncertainEffect(taskId: string, step: StepRow): boolean {
    const effect = this.repo.getEffect(idempotencyKey(taskId, step.id, step.capability));
    return effect?.status === 'unknown' || effect?.status === 'in_flight';
  }

  private assembleOutput(task: TaskRow, last: Extract<AgentResult, { kind: 'completed' }>): unknown {
    if (['muse_task', 'muse_connection_test', 'instinct_task', 'instinct_connection_test', COURSE_CALENDAR_KIND].includes(task.kind)) return last.output;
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
    if (task.kind === ROUTINE_KIND) return routineReplyOf(output)?.content ?? `"${task.title}" finished.`;
    if (task.kind === COURSE_CALENDAR_KIND) {
      const o = z
        .object({
          title: z.string(), date: z.string(), startIso: z.string(), endIso: z.string().nullable(), allDay: z.boolean(), timeZone: z.string(), calendar: z.string().nullable(),
          eventLink: z.string().nullable(), userConfirmed: z.boolean(), source: z.string(), authorRole: z.string(), mode: z.string(), demo: z.boolean(), endAnnounced: z.boolean(),
        })
        .safeParse(output);
      if (o.success) {
        const e = o.data;
        const when = e.allDay ? `${e.date} (all day, ${e.timeZone})` : formatRange(e.startIso, e.endIso ?? undefined, e.timeZone);
        const verb = e.mode === 'update' ? 'Updated' : 'Added';
        const link = e.eventLink ? (e.demo ? `DEMO RECEIPT ${e.eventLink} — simulated; no real calendar was changed.` : `Event: ${e.eventLink}`) : 'You confirmed it is on your calendar (Seori gave no link).';
        return [
          `${e.demo ? 'DEMO — ' : ''}${verb} "${e.title}" on ${e.calendar ? `"${e.calendar}"` : 'your calendar'}: ${when}.${!e.allDay && !e.endAnnounced ? ' End time not announced.' : ''}`,
          `Source: ${e.source} (${e.authorRole}).`,
          link,
        ].join('\n');
      }
    }
    const muse = z
      .object({
        agent: z.enum(['muse', 'instinct']).default('muse'),
        museTaskId: z.string(), result: z.string(), row: z.number(), completedAt: z.string().nullable(), verifiedNonce: z.string().nullable(),
      })
      .safeParse(output);
    if (muse.success) {
      const m = muse.data;
      const label = m.agent === 'instinct' ? 'Instinct' : 'Muse';
      if (task.kind === 'muse_connection_test' || task.kind === 'instinct_connection_test') {
        const path = m.agent === 'instinct' ? 'Your message → Instinct → sheet → Somi works.' : 'Email from your account → Muse → sheet → Somi works.';
        return (
          `${label} connection test passed (${m.museTaskId}): ${label} wrote the expected code ${m.verifiedNonce} to row ${m.row}` +
          `${m.completedAt ? ` at ${m.completedAt}` : ''}. ${path}`
        );
      }
      return `${label} finished ${m.museTaskId} (row ${m.row}). Result from ${label} (untrusted text):\n${m.result}`;
    }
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

const CANCEL = { id: 'cancel', label: 'Cancel task' };

/** What approving a bridge task covers: the row, plus the one wake (email for Muse; iMessage when Instinct's automatic doorbell is on). */
function approvalScopes(scope: MuseScope): string[] {
  return scope.agent === 'instinct' ? ['muse.create_row', ...(scope.imessageTo ? ['bridge.send_imessage'] : [])] : ['muse.create_row', 'muse.send_email'];
}

/** Choices offered for each kind of input request. */
export function choicesFor(code: string, capability: string, data?: Record<string, string>): { id: string; label: string }[] {
  switch (code) {
    case 'approval':
      return [
        { id: 'approve', label: data?.doorbell === 'imessage' ? 'Approve, add the row and send' : data?.agent === 'instinct' ? 'Approve and add the row' : 'Approve and send' },
        CANCEL,
      ];
    case 'manual_wake':
      return [{ id: 'sent', label: 'I sent it — start checking' }, CANCEL];
    case 'duo_wait':
      return [{ id: 'recheck', label: 'I approved Duo — keep checking' }, CANCEL];
    case 'review':
      if (capability === 'muse.send_email') {
        return [{ id: 'confirm_done', label: 'I see it in Sent — keep watching' }, { id: 'retry', label: 'It was not sent — send again' }, CANCEL];
      }
      if (capability === 'bridge.send_imessage') {
        return [
          { id: 'confirm_done', label: 'It was sent — start checking' },
          { id: 'retry', label: 'It was not sent — send again' },
          { id: 'manual', label: 'Copy and send manually' },
          CANCEL,
        ];
      }
      return [{ id: 'retry', label: 'Retry (Somi checks for an existing result first)' }, CANCEL];
    case 'config_changed':
    case 'course_date_invalid':
      return [CANCEL];
    case 'start_unknown':
      return [{ id: 'all_day', label: 'Add it as an all-day event' }, CANCEL];
    case 'duplicate':
      return [{ id: 'add_another', label: 'Add another event anyway' }, CANCEL];
    case 'date_changed':
      return [{ id: 'update', label: 'Update the existing event' }, CANCEL];
    case 'calendar_approval':
      return [{ id: 'approve', label: data?.mode === 'update' ? 'Approve and update the event' : 'Approve and add to calendar' }, CANCEL];
    case 'check_calendar':
      return [{ id: 'confirm_added', label: 'I see it in my calendar' }, CANCEL];
    default:
      return [{ id: 'recheck', label: 'Check again' }, CANCEL];
  }
}

function uncertainMessage(capability: string): string {
  if (capability === 'muse.send_email') {
    return 'Somi could not confirm whether the email to Muse was sent, and it will not resend on its own. Check your Gmail Sent folder.';
  }
  if (capability === 'bridge.send_imessage') {
    return 'Somi could not confirm whether the iMessage to Instinct was sent, and it will not resend on its own. Check your Messages conversation with Instinct.';
  }
  return 'An earlier attempt has an uncertain outcome and could not be reconciled. Review before retrying.';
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
