/**
 * Shared runtime schemas and types (SOMI_DESIGN.md §8).
 * Every untrusted boundary (IPC, runtime messages, adapter results, persisted
 * JSON) is parsed with these schemas. Types are inferred from the schemas so
 * the two can never drift.
 */
import { z } from 'zod';
import { DEFAULT_MUSE_SETTINGS, GoogleShellStatus, MuseSettings } from './muse';
import { DEFAULT_INSTINCT_SETTINGS, InstinctSettings } from './messages';

// ---------------------------------------------------------------------------
// Identifiers
// ---------------------------------------------------------------------------

/** Prefixed identifiers, e.g. `task_3f2a…`. */
export const idSchema = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9-]{8,64}$`), `expected ${prefix}_ identifier`);

export const TaskId = idSchema('task');
export const StepId = idSchema('step');
export const MessageId = idSchema('msg');
export const EffectId = idSchema('eff');

const isoUtc = z.iso.datetime({ offset: false });
const rfc3339WithOffset = z.iso.datetime({ offset: true, local: false });

// ---------------------------------------------------------------------------
// Core enums
// ---------------------------------------------------------------------------

export const ConnectionMode = z.enum(['demo', 'live', 'unconfigured', 'unsupported']);
export type ConnectionMode = z.infer<typeof ConnectionMode>;

export const TaskStatus = z.enum([
  'queued',
  'running',
  'waiting_external',
  'waiting_user',
  'paused',
  'succeeded',
  'failed',
  'cancelled',
]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const TERMINAL_TASK_STATUSES: readonly TaskStatus[] = ['succeeded', 'failed', 'cancelled'];

export const StepStatus = z.enum(['pending', 'running', 'waiting', 'succeeded', 'failed', 'skipped']);
export type StepStatus = z.infer<typeof StepStatus>;

export const EffectStatus = z.enum(['prepared', 'in_flight', 'confirmed', 'unknown', 'failed']);
export type EffectStatus = z.infer<typeof EffectStatus>;

export const DisplayMode = z.enum(['companion', 'compact', 'hidden']);
export type DisplayMode = z.infer<typeof DisplayMode>;

export const CharacterState = z.enum([
  'idle',
  'listening',
  'planning',
  'working',
  'waiting',
  'needs-input',
  'error',
  'speaking',
]);
export type CharacterState = z.infer<typeof CharacterState>;

// ---------------------------------------------------------------------------
// Domain contracts
// ---------------------------------------------------------------------------

export const Evidence = z.object({
  sourceId: z.string().min(1),
  sourceUrl: z.url({ protocol: /^https?$/ }).optional(),
  observedAt: isoUtc,
  excerpt: z.string().max(500).optional(),
  authority: z.enum(['instructor', 'ta', 'student', 'unknown']),
});
export type Evidence = z.infer<typeof Evidence>;

export const ExamDetails = z.object({
  courseId: z.string().min(1),
  title: z.string().min(1),
  start: rfc3339WithOffset,
  end: rfc3339WithOffset.optional(),
  timeZone: z.string().min(1),
  location: z.string().optional(),
  evidence: z.array(Evidence),
  unresolvedFields: z.array(z.string()),
});
export type ExamDetails = z.infer<typeof ExamDetails>;

export const ActionReceipt = z.object({
  operationId: z.string().min(1),
  provider: z.string().min(1),
  externalId: z.string().min(1),
  url: z.url({ protocol: /^https?$/ }).optional(),
  verifiedAt: isoUtc,
  mode: z.enum(['demo', 'live']),
});
export type ActionReceipt = z.infer<typeof ActionReceipt>;

export const AgentJob = z.object({
  taskId: TaskId,
  stepId: StepId,
  capability: z.string().regex(/^[a-z]+\.[a-z_]+$/),
  input: z.record(z.string(), z.unknown()),
  connectionId: z.string().min(1),
  permissionGrantIds: z.array(z.string()),
  idempotencyKey: z.string().min(16),
  deadlineAt: isoUtc,
});
export type AgentJob = z.infer<typeof AgentJob>;

export const AgentResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('completed'), output: z.unknown(), receipts: z.array(ActionReceipt) }),
  z.object({ kind: z.literal('waiting'), watchId: z.string().min(1), nextCheckAt: isoUtc }),
  z.object({
    kind: z.literal('needs_input'),
    reason: z.string(),
    fields: z.array(z.string()),
    /** Machine-readable kind of input needed; selects the choices offered to the user. */
    code: z.string().optional(),
    /** Small non-secret values needed to resolve the request (e.g. a result fingerprint). */
    data: z.record(z.string(), z.string()).optional(),
  }),
  z.object({ kind: z.literal('failed'), code: z.string(), retryable: z.boolean(), message: z.string() }),
]);
export type AgentResult = z.infer<typeof AgentResult>;

// ---------------------------------------------------------------------------
// Connections and preferences
// ---------------------------------------------------------------------------

export const ConnectionInfo = z.object({
  id: z.string(),
  label: z.string(),
  mode: ConnectionMode,
  reason: z.string(),
  capabilities: z.array(z.string()),
});
export type ConnectionInfo = z.infer<typeof ConnectionInfo>;

/**
 * Electron accelerator syntax, restricted to printable modifier+key combos.
 * Registration success is still checked at runtime by the shortcut manager.
 */
export const Accelerator = z
  .string()
  .max(64)
  .regex(
    /^((CommandOrControl|CmdOrCtrl|Command|Cmd|Control|Ctrl|Alt|Option|Shift|Super|Meta)\+)+([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Tab|Enter|Escape|Up|Down|Left|Right|Plus|[`\-=[\];',./\\])$/,
    'expected an accelerator such as CommandOrControl+Shift+Space',
  );

export const Preferences = z.object({
  displayMode: DisplayMode,
  shortcut: Accelerator,
  companionAlwaysOnTop: z.boolean(),
  timeZone: z.string().min(1),
  /** Live mode enables live adapters (Muse bridge). Applied at launch. */
  liveMode: z.boolean(),
  muse: MuseSettings,
  /** How Somi wakes Instinct: manual Copy + "I sent it", or one iMessage from this Mac. */
  instinct: InstinctSettings,
});
export type Preferences = z.infer<typeof Preferences>;

export const DEFAULT_PREFERENCES: Preferences = {
  displayMode: 'companion',
  shortcut: 'CommandOrControl+Shift+Space',
  companionAlwaysOnTop: true,
  timeZone: 'America/Los_Angeles',
  liveMode: false,
  muse: DEFAULT_MUSE_SETTINGS,
  instinct: DEFAULT_INSTINCT_SETTINGS,
};

export const PreferencesPatch = Preferences.partial().strict();
export type PreferencesPatch = z.infer<typeof PreferencesPatch>;

// ---------------------------------------------------------------------------
// Views sent to the renderer (no secrets, ever)
// ---------------------------------------------------------------------------

export const MessageView = z.object({
  id: MessageId,
  role: z.enum(['user', 'somi', 'system']),
  content: z.string(),
  createdAt: isoUtc,
  taskId: TaskId.nullable(),
});
export type MessageView = z.infer<typeof MessageView>;

export const StepView = z.object({
  id: StepId,
  index: z.number().int(),
  capability: z.string(),
  title: z.string(),
  owner: z.string(),
  status: StepStatus,
  attempts: z.number().int(),
  runAfter: isoUtc.nullable(),
  output: z.unknown().nullable(),
});
export type StepView = z.infer<typeof StepView>;

export const InputRequest = z.object({
  code: z.string(),
  message: z.string(),
  choices: z.array(z.object({ id: z.string(), label: z.string() })),
  data: z.record(z.string(), z.string()).optional(),
});
export type InputRequest = z.infer<typeof InputRequest>;

export const TaskView = z.object({
  id: TaskId,
  title: z.string(),
  request: z.string(),
  status: TaskStatus,
  connectionMode: ConnectionMode,
  createdAt: isoUtc,
  updatedAt: isoUtc,
  lastCheckAt: isoUtc.nullable(),
  nextCheckAt: isoUtc.nullable(),
  statusReason: z.string().nullable(),
  inputRequest: InputRequest.nullable(),
  steps: z.array(StepView),
  receipts: z.array(ActionReceipt),
  output: z.unknown().nullable(),
});
export type TaskView = z.infer<typeof TaskView>;

export const RuntimeSnapshot = z.object({
  mode: z.enum(['demo', 'live']),
  messages: z.array(MessageView),
  tasks: z.array(TaskView),
  preferences: Preferences,
  connections: z.array(ConnectionInfo),
  characterState: CharacterState,
});
export type RuntimeSnapshot = z.infer<typeof RuntimeSnapshot>;

export const ShortcutStatus = z.object({
  accelerator: z.string(),
  registered: z.boolean(),
  error: z.string().nullable(),
});
export type ShortcutStatus = z.infer<typeof ShortcutStatus>;

export const ShellState = z.object({
  platform: z.string(),
  shortcut: ShortcutStatus,
  runtimeAvailable: z.boolean(),
  runtimeError: z.string().nullable(),
  desktopToolsAvailable: z.boolean(),
  desktopToolsReason: z.string().nullable(),
  /** Mode the running app is actually in (may differ from the saved preference until relaunch). */
  effectiveMode: z.enum(['demo', 'live']),
  forcedDemo: z.boolean(),
  google: GoogleShellStatus,
});
export type ShellState = z.infer<typeof ShellState>;

export const AppState = z.object({
  snapshot: RuntimeSnapshot.nullable(),
  shell: ShellState,
});
export type AppState = z.infer<typeof AppState>;
