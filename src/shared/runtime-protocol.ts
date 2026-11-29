/**
 * Main ⇄ task-runtime (utility process) protocol. Both sides validate every
 * message; a malformed message is dropped and reported, never executed.
 */
import { z } from 'zod';
import { DesktopRequest, DesktopResult } from './desktop';
import { PreferencesPatch, RuntimeSnapshot, TaskId } from './schemas';

export const RuntimeRequest = z.discriminatedUnion('method', [
  z.object({ method: z.literal('snapshot'), params: z.object({}).strict() }),
  z.object({ method: z.literal('chat.send'), params: z.object({ text: z.string().min(1).max(4000) }).strict() }),
  z.object({ method: z.literal('task.control'), params: z.object({ taskId: TaskId, action: z.enum(['pause', 'resume', 'cancel']) }).strict() }),
  z.object({ method: z.literal('prefs.update'), params: PreferencesPatch }),
]);
export type RuntimeRequest = z.infer<typeof RuntimeRequest>;

export const MainToRuntime = z.discriminatedUnion('type', [
  z.object({ type: z.literal('request'), id: z.number().int().nonnegative(), request: RuntimeRequest }),
  z.object({ type: z.literal('desktop.response'), id: z.number().int().nonnegative(), result: DesktopResult }),
  z.object({ type: z.literal('shutdown') }),
]);
export type MainToRuntime = z.infer<typeof MainToRuntime>;

export const RuntimeToMain = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('fatal'), error: z.string() }),
  z.object({ type: z.literal('stopped') }),
  z.object({ type: z.literal('snapshot'), snapshot: RuntimeSnapshot }),
  z.object({ type: z.literal('response'), id: z.number().int(), ok: z.boolean(), result: z.unknown().optional(), error: z.string().optional() }),
  z.object({ type: z.literal('desktop.request'), id: z.number().int().nonnegative(), request: DesktopRequest }),
]);
export type RuntimeToMain = z.infer<typeof RuntimeToMain>;
