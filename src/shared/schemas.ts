/**
 * Shared runtime schemas and types (SOMI_DESIGN.md §8).
 * Every untrusted boundary (IPC, runtime messages, adapter results, persisted
 * JSON) is parsed with these schemas. Types are inferred from the schemas so
 * the two can never drift.
 */
import { z } from 'zod';
import { DEFAULT_SETUP, SetupSettings } from './setup';
import { DEFAULT_HEADS_UP_SETTINGS, HeadsUpSettings, HeadsUpView, HeadsUpWatchStatus } from './heads-up';
import { DEFAULT_MUSE_SETTINGS, GoogleShellStatus, MuseSettings } from './muse';
import { DEFAULT_INSTINCT_SETTINGS, InstinctSettings } from './messages';
import { Accelerator } from './accelerator';
import { DEFAULT_VOICE_SETTINGS, VoiceSettings, VoiceShellStatus } from './voice';
import { DEFAULT_WAKE_SETTINGS, WakeShellStatus, WakeWordSettings } from './wake';
import { DEFAULT_ROUTING, RoutingSettings } from './routing';
import { DEFAULT_LANGUAGE_SETTINGS, LanguageSettings } from './language';
import { DEFAULT_ROUTINES, RoutineSettings } from './routines';
import { SpotifyShellStatus } from './spotify';
import { BlockView, FocusView } from './focus';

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

export { Accelerator } from './accelerator';

/** Free-standing character (default) or the framed face card. */
export const CompanionStyle = z.enum(['character', 'box']);
export type CompanionStyle = z.infer<typeof CompanionStyle>;
/** Minutes of continuous use before Somi tucks into the screen edge; 0 = never. */
export const TuckAfterMinutes = z.union([z.literal(0), z.literal(20), z.literal(45), z.literal(90)]);
export type TuckAfterMinutes = z.infer<typeof TuckAfterMinutes>;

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
  companionStyle: CompanionStyle,
  /** In-app Reduce Motion. macOS Reduce Motion also applies when this is off. */
  reduceMotion: z.boolean(),
  tuckAfterMinutes: TuckAfterMinutes,
  /**
   * Approval policy: ask only for important actions (default), before every agent task, or never
   * (D-051: Somi runs every task without an approval card; factual questions still come to the user).
   */
  askBefore: z.enum(['important', 'every_agent_task', 'never']),
  /** Model tokens (input + output) Somi may use in any 24 h window; at the limit it pauses and explains. */
  modelDailyTokenBudget: z.number().int().min(10_000).max(5_000_000),
  /** The Google Calendar Seori adds course dates to (by name). Unset → every calendar write asks first (D-046). */
  calendarName: z.string().trim().min(1).max(100).nullable(),
  /** Sera heads-ups (D-052): watch the task sheet's Heads-ups tab and show new rows as bubbles. Off by default. */
  headsUps: HeadsUpSettings,
  /** How chat shows (D-053): the chat window, or speech bubbles beside the companion on the desktop. */
  chatStyle: z.enum(['window', 'bubbles']),
  /** Voice (M6): push-to-talk and spoken replies through ElevenLabs. */
  voice: VoiceSettings,
  /** "Hey Somi" wake word (M8, D-068). Off by default. */
  wakeWord: WakeWordSettings,
  /** Deterministic routing table (M8, D-069): keyword or phrase → construct, applied after planning. */
  routing: RoutingSettings,
  /** Routines (M8, D-070): trigger phrase → fixed steps, no planner call. Changed only through the routines commands (they own approval). */
  routines: RoutineSettings,
  /** Browser for private windows and "open … in a browser" when none is named (D-060); null → the system default. */
  preferredBrowser: z.string().trim().min(1).max(200).nullable(),
  /** First-run setup checklist (M7). */
  setup: SetupSettings,
  /** Sticky reply language (M10, D-076): detected from voice or typed text, or locked. */
  language: LanguageSettings,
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
  companionStyle: 'character',
  reduceMotion: false,
  tuckAfterMinutes: 45,
  askBefore: 'important',
  modelDailyTokenBudget: 200_000,
  calendarName: null,
  headsUps: DEFAULT_HEADS_UP_SETTINGS,
  chatStyle: 'window',
  voice: DEFAULT_VOICE_SETTINGS,
  wakeWord: DEFAULT_WAKE_SETTINGS,
  routing: DEFAULT_ROUTING,
  routines: DEFAULT_ROUTINES,
  preferredBrowser: null,
  setup: DEFAULT_SETUP,
  language: DEFAULT_LANGUAGE_SETTINGS,
};

/** Routines are not patchable here: saving one goes through the runtime, which records its approval (D-070). */
export const PreferencesPatch = Preferences.omit({ routines: true }).partial().strict();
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
  /** What Somi may say aloud for this message (its own words only; never agent results or heads-ups). M6. */
  speech: z.string().nullable().optional(),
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
  /** Set when the task ran without asking under the M2 approval policy, e.g. "policy:auto". */
  policy: z.string().nullable().optional(),
  /** A routine's child task points at the routine run (D-070). */
  parentId: TaskId.nullable().optional(),
});
export type TaskView = z.infer<typeof TaskView>;

export const RuntimeSnapshot = z.object({
  mode: z.enum(['demo', 'live']),
  messages: z.array(MessageView),
  tasks: z.array(TaskView),
  preferences: Preferences,
  connections: z.array(ConnectionInfo),
  characterState: CharacterState,
  /** D-052: recent Sera heads-ups (newest first) and the watcher's status. */
  headsUps: z.array(HeadsUpView).optional(),
  headsUpWatch: HeadsUpWatchStatus.optional(),
  /** M9 (D-074): focus rules, session, settings and today's totals per rule site (no URLs). */
  focus: FocusView.optional(),
  /** M2: model use in the last 24 h and which planner is active (no prompt or reply text). */
  modelUsage: z
    .object({
      provider: z.enum(['deterministic', 'claude']),
      calls: z.number().int().nonnegative(),
      inputTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
    })
    .optional(),
});
export type RuntimeSnapshot = z.infer<typeof RuntimeSnapshot>;

export const ShortcutStatus = z.object({
  accelerator: z.string(),
  registered: z.boolean(),
  error: z.string().nullable(),
});
export type ShortcutStatus = z.infer<typeof ShortcutStatus>;

/** A real task event the companion calls out (task done, needs you, Duo wait, failed). */
export const CalloutKind = z.enum(['done', 'needs-you', 'duo', 'failed']);
export type CalloutKind = z.infer<typeof CalloutKind>;
export const CalloutEvent = z.object({
  /** taskId:status[:inputCode] — one callout per id per session. */
  id: z.string().max(200),
  kind: CalloutKind,
  taskId: TaskId,
  title: z.string(),
  agent: z.enum(['seori', 'sera']).nullable(),
  at: isoUtc,
});
export type CalloutEvent = z.infer<typeof CalloutEvent>;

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
  /** Spotify (D-065): only whether a Client ID and a sign-in are stored. */
  spotify: SpotifyShellStatus,
  /** Somi's model key: only whether one is stored (the key itself never leaves main). */
  model: z.object({ configured: z.boolean(), secureStorageAvailable: z.boolean() }),
  /** Session callouts not yet opened or dismissed, newest first (also shown in chat for keyboard users). */
  notices: z.array(CalloutEvent),
  /** Tasks that succeeded this session and haven't been looked at yet (drives the "done" face). */
  unseenDone: z.array(TaskId),
  /** The banner currently up (seq changes per show), or null. The callout window renders from this. */
  callout: z
    .object({
      seq: z.number().int(),
      events: z.array(CalloutEvent).max(10),
      /** A Sera heads-up bubble (D-052), shown one at a time; untrusted text. */
      headsUp: HeadsUpView.optional(),
      /** Somi's own focus-guard line (D-074): a nag, a scolding or the weekly summary. */
      nag: z.object({ text: z.string().max(1500) }).optional(),
    })
    .refine((c) => c.events.length > 0 || c.headsUp !== undefined || c.nag !== undefined, 'a callout shows task events, a heads-up or a nag')
    .nullable(),
  /** Companion layout: peeking from a screen edge (Compact, or tucked while you work). */
  companion: z.object({
    peekSide: z.enum(['left', 'right']).nullable(),
    /** True when Somi tucked itself away (not Compact); a click brings it back out. */
    tucked: z.boolean(),
    /** During the double-click dash only: the window spans to the edge; figure and landing spot inside it (px). */
    dash: z.object({ side: z.enum(['left', 'right']), offsetX: z.number().int(), targetX: z.number().int(), width: z.number().int() }).nullable(),
  }),
  /** Speech-bubble chat (D-053): which side of Somi the bubbles sit on, and whether the type-here bubble is open. */
  bubble: z.object({ side: z.enum(['left', 'right']), composing: z.boolean() }),
  /** Voice (M6): status only; the ElevenLabs key never leaves main. */
  voice: VoiceShellStatus,
  /** "Hey Somi" (D-068): whether the wake-word microphone is open, and why not. */
  wake: WakeShellStatus,
  /** Focus guard (M9, D-074): the blocking screen's content, polling and per-browser Automation state. */
  focus: z.object({
    block: BlockView.nullable(),
    /** The last block-screen button's outcome ("That tab already moved on…"), or null. */
    blockNote: z.string().max(300).nullable(),
    polling: z.boolean(),
    browsers: z.record(z.string(), z.enum(['unknown', 'ok', 'denied', 'error'])),
    tickMs: z.number().int().nonnegative().nullable(),
    note: z.string().max(400).nullable(),
  }),
  /** The installed app (M7): packaging and login-item status. */
  app: z.object({
    packaged: z.boolean(),
    version: z.string(),
    launchAtLogin: z.boolean(),
    /** Launch at login only applies to the installed app (a dev run would register Electron itself). */
    loginItemSupported: z.boolean(),
    /** e.g. macOS wants the login item approved in System Settings; null when nothing to say. */
    loginItemNote: z.string().nullable(),
    /** Character art found for the art-free packaged build (D-034, M7). */
    artInstalled: z.boolean(),
  }),
});
export type ShellState = z.infer<typeof ShellState>;

export const AppState = z.object({
  snapshot: RuntimeSnapshot.nullable(),
  shell: ShellState,
});
export type AppState = z.infer<typeof AppState>;
