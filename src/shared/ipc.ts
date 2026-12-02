/**
 * Renderer ⇄ main IPC contract. Each invoke channel has a strict request
 * schema; main rejects unknown channels, untrusted senders, and invalid
 * payloads before any handler runs (see src/main/ipc.ts).
 */
import { z } from 'zod';
import { Accelerator, DisplayMode, PreferencesPatch, TaskId } from './schemas';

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
} as const;

export type IpcChannel = keyof typeof ipcRequestSchemas;
export type IpcRequest<C extends IpcChannel> = z.infer<(typeof ipcRequestSchemas)[C]>;

export const IPC_EVENT_STATE = 'state:changed';
export const IPC_EVENT_OPEN_TAB = 'ui:open-tab';
export const UiTab = z.enum(['chat', 'tasks', 'settings']);
export type UiTab = z.infer<typeof UiTab>;

/** Uniform result envelope so the renderer never sees raw exceptions. */
export type IpcResult<T = unknown> = { ok: true; value: T } | { ok: false; error: string };

export function isIpcChannel(value: unknown): value is IpcChannel {
  return typeof value === 'string' && Object.hasOwn(ipcRequestSchemas, value);
}
