/**
 * Renderer ⇄ main IPC contract. Each invoke channel has a strict request
 * schema; main rejects unknown channels, untrusted senders, and invalid
 * payloads before any handler runs (see src/main/ipc.ts).
 */
import { z } from 'zod';
import { Accelerator, CalloutEvent, DisplayMode, PreferencesPatch, TaskId } from './schemas';
import { AudioMime, MAX_AUDIO_BYTES, MAX_RECORDING_MS } from './voice';
import { SpotifyClientId } from './spotify';
import { WakeWordSettings } from './wake';
import { RoutineId, RoutineOp } from './routines';
import { BlockAction, FocusOp } from './focus';

export const ChatSendRequest = z.object({ text: z.string().trim().min(1).max(4000) }).strict();
export const TaskControlRequest = z
  .object({ taskId: TaskId, action: z.enum(['pause', 'resume', 'cancel']) })
  .strict();
export const SetDisplayModeRequest = z.object({ mode: DisplayMode }).strict();
export const SetShortcutRequest = z.object({ accelerator: Accelerator }).strict();
export const EmptyRequest = z.object({}).strict();
export const TaskResolveRequest = z
  .object({ taskId: TaskId, choice: z.string().regex(/^[a-z_]{2,32}$/) })
  .strict();
export const CheckSheetRequest = z
  .object({ spreadsheet: z.string().trim().min(1).max(500), sheetName: z.string().trim().max(100).nullable() })
  .strict();

export const TaskOpenRequest = z.object({ taskId: TaskId }).strict();
export const CalloutDismissRequest = z.object({ id: z.string().max(200).nullable() }).strict();

const ScreenCoord = z.number().int().min(-100_000).max(100_000);
/** Moving the companion: pointer positions in screen coordinates (main moves the window). */
export const CompanionDragRequest = z.object({ phase: z.enum(['start', 'move', 'end']), x: ScreenCoord, y: ScreenCoord }).strict();
/** Whether the pointer is over the character (the rest of the window lets clicks through). */
export const CompanionHitRequest = z.object({ over: z.boolean() }).strict();

const VoiceSessionId = z.string().regex(/^voice_[a-z0-9]{1,16}_\d{1,9}$/);
/** Recorded audio bytes: in memory only, size-capped, never written to disk (M6). */
export const AudioBytes = z.custom<Uint8Array>((v) => v instanceof Uint8Array && v.byteLength > 0 && v.byteLength <= MAX_AUDIO_BYTES, {
  message: `expected 1 to ${MAX_AUDIO_BYTES} bytes of audio`,
});
export const VoiceTranscribeRequest = z
  .object({ sessionId: VoiceSessionId, audio: AudioBytes, mime: AudioMime, durationMs: z.number().int().min(0).max(MAX_RECORDING_MS + 5_000) })
  .strict();

export const ipcRequestSchemas = {
  'state:get': EmptyRequest,
  'chat:send': ChatSendRequest,
  'task:control': TaskControlRequest,
  'prefs:update': PreferencesPatch,
  /** Settings → Routines (D-070): save (approving exactly the shown steps), enable, delete, deadline; and Run now. */
  'routines:update': RoutineOp,
  'routines:run': z.object({ id: RoutineId }).strict(),
  'display:set-mode': SetDisplayModeRequest,
  'shortcut:set': SetShortcutRequest,
  'window:open-chat': EmptyRequest,
  'task:resolve': TaskResolveRequest,
  'google:import-client': EmptyRequest,
  'google:connect': EmptyRequest,
  'google:disconnect': EmptyRequest,
  /** Spotify (D-065): the developer app's Client ID (public in PKCE), browser sign-in, sign-out. */
  'spotify:set-client': z.object({ clientId: SpotifyClientId }).strict(),
  'spotify:connect': EmptyRequest,
  'spotify:disconnect': z.object({ forgetClient: z.boolean() }).strict(),
  'muse:check-sheet': CheckSheetRequest,
  'app:relaunch': EmptyRequest,
  /** Reads an Anthropic API key from the clipboard in main and stores it encrypted (never via the renderer). */
  'model:import-key': EmptyRequest,
  'model:clear-key': EmptyRequest,
  /** Reads the Heads-ups tab's header through the Google broker and reports problems (D-052). */
  'headsups:check-tab': z.object({ tabName: z.string().trim().min(1).max(100) }).strict(),
  'task:open': TaskOpenRequest,
  'callout:dismiss': CalloutDismissRequest,
  'companion:drag': CompanionDragRequest,
  'companion:hit': CompanionHitRequest,
  'companion:untuck': EmptyRequest,
  'companion:jump': z.object({ animate: z.boolean() }).strict(),
  /** Speech-bubble window (D-053): the height its bubbles need (0 = nothing to show), and opening/closing the type-here bubble. */
  'bubble:layout': z.object({ height: z.number().int().min(0).max(2000) }).strict(),
  'bubble:compose': z.object({ open: z.boolean() }).strict(),
  /** Voice (M6). The mic button asks main to arm a capture session (hotkey sessions start in main). */
  'voice:begin': z.object({ source: z.literal('button') }).strict(),
  'voice:transcribe': VoiceTranscribeRequest,
  'voice:cancel': z.object({ sessionId: VoiceSessionId.nullable() }).strict(),
  /** Stop speaking now (Stop button or Esc in a Somi window). */
  'voice:stop': EmptyRequest,
  'voice:playback': z.object({ id: z.string().min(1).max(80), state: z.enum(['ended', 'error']) }).strict(),
  /** Reads an ElevenLabs API key from the clipboard in main and stores it encrypted (never via the renderer). */
  'voice:import-key': EmptyRequest,
  'voice:clear-key': EmptyRequest,
  'voice:test-key': EmptyRequest,
  'voice:list-voices': EmptyRequest,
  'voice:set-ptt': SetShortcutRequest,
  /** Settings: speak a fixed sample sentence with the chosen voice and model. */
  'voice:preview': EmptyRequest,
  /** "Hey Somi" (D-068): the wake-word setting. Main may ask macOS for the microphone when it's turned on. */
  'wake:set': WakeWordSettings.strict(),
  /** Settings → Desktop (D-060): the installed browsers and app count; refresh rescans the app folders. */
  'desktop:apps': EmptyRequest,
  'desktop:refresh-apps': EmptyRequest,
  /** M7: the setup checklist window, Settings shortcuts, and data controls. */
  'setup:open': EmptyRequest,
  'setup:close': EmptyRequest,
  'window:open-settings': EmptyRequest,
  'app:set-login-item': z.object({ open: z.boolean() }).strict(),
  /** Main shows a save dialog and writes a sanitized zip; nothing comes back but the outcome. */
  'app:export-diagnostics': EmptyRequest,
  /** Main asks for confirmation in a native dialog, then wipes the data folder and relaunches. */
  'app:delete-all-data': EmptyRequest,
  /** Settings → Focus (D-074): rules, sessions and options; the runtime applies the focus-session lock. */
  'focus:update': FocusOp,
  /** The blocking screen's buttons: Close tab (re-checked in main), 5 more minutes, typing and sending a "for school" reason. */
  'focus:block': BlockAction,
} as const;

export type IpcChannel = keyof typeof ipcRequestSchemas;
export type IpcRequest<C extends IpcChannel> = z.infer<(typeof ipcRequestSchemas)[C]>;

export const IPC_EVENT_STATE = 'state:changed';
export const IPC_EVENT_OPEN_TAB = 'ui:open-tab';
/** Real events to call out (several at once → one "many" banner). */
export const CalloutShow = z.object({ events: z.array(CalloutEvent).max(10) }).strict();
export type CalloutShow = z.infer<typeof CalloutShow>;
/** main → chat window: open the Tasks tab on this task. */
export const IPC_EVENT_FOCUS_TASK = 'ui:focus-task';
/** main → companion window: pointer offset from the companion (screen px), so Somi can glance at it. */
export const IPC_EVENT_POINTER = 'companion:pointer';
/** main → recording window: push-to-talk started (hotkey), released, or cancelled (Esc, cap). */
export const IPC_EVENT_VOICE_PTT = 'voice:ptt';
/** main → chat window: play this reply audio (bytes, in memory), or stop now. */
export const IPC_EVENT_VOICE_PLAY = 'voice:play';
export const IPC_EVENT_VOICE_STOP = 'voice:stop-playback';
export const VoicePttEvent = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), sessionId: VoiceSessionId, maxMs: z.number().int(), fixture: z.boolean(), source: z.enum(['hotkey', 'wake']).optional() }),
  z.object({ action: z.enum(['stop', 'cancel']), sessionId: VoiceSessionId }),
]);
export type VoicePttEvent = z.infer<typeof VoicePttEvent>;
export const VoicePlayEvent = z.object({ id: z.string(), audio: z.custom<Uint8Array>((v) => v instanceof Uint8Array), fixture: z.boolean() });
export type VoicePlayEvent = z.infer<typeof VoicePlayEvent>;
export const UiTab = z.enum(['chat', 'tasks', 'agents', 'settings']);
export type UiTab = z.infer<typeof UiTab>;

/** Uniform result envelope so the renderer never sees raw exceptions. */
export type IpcResult<T = unknown> = { ok: true; value: T } | { ok: false; error: string };

export function isIpcChannel(value: unknown): value is IpcChannel {
  return typeof value === 'string' && Object.hasOwn(ipcRequestSchemas, value);
}
