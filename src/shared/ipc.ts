/**
 * Renderer ⇄ main IPC contract. Each invoke channel has a strict request
 * schema; main rejects unknown channels, untrusted senders, and invalid
 * payloads before any handler runs (see src/main/ipc.ts).
 */
import { z } from 'zod';
import { Accelerator, CalloutEvent, DisplayMode, PreferencesPatch, TaskId } from './schemas';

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

export const ipcRequestSchemas = {
  'state:get': EmptyRequest,
  'chat:send': ChatSendRequest,
  'task:control': TaskControlRequest,
  'prefs:update': PreferencesPatch,
  'display:set-mode': SetDisplayModeRequest,
  'shortcut:set': SetShortcutRequest,
  'window:open-chat': EmptyRequest,
  'task:resolve': TaskResolveRequest,
  'google:import-client': EmptyRequest,
  'google:connect': EmptyRequest,
  'google:disconnect': EmptyRequest,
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
export const UiTab = z.enum(['chat', 'tasks', 'agents', 'settings']);
export type UiTab = z.infer<typeof UiTab>;

/** Uniform result envelope so the renderer never sees raw exceptions. */
export type IpcResult<T = unknown> = { ok: true; value: T } | { ok: false; error: string };

export function isIpcChannel(value: unknown): value is IpcChannel {
  return typeof value === 'string' && Object.hasOwn(ipcRequestSchemas, value);
}
