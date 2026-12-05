/**
 * Main ⇄ task-runtime (utility process) protocol. Both sides validate every
 * message; a malformed message is dropped and reported, never executed.
 */
import { z } from 'zod';
import { DesktopRequest, DesktopResult, ResolveRequest, ResolveResult } from './desktop';
import { GoogleOp, GoogleOpResult } from './muse';
import { WakeSendRequest, WakeSendResult } from './messages';
import { ModelRequest, ModelResult } from './model';
import { PreferencesPatch, RuntimeSnapshot, TaskId } from './schemas';
import { RoutineId, RoutineOp } from './routines';
import { FocusAllow, FocusObservation, FocusOp } from './focus';

export const RuntimeRequest = z.discriminatedUnion('method', [
  z.object({ method: z.literal('snapshot'), params: z.object({}).strict() }),
  z.object({
    method: z.literal('chat.send'),
    params: z
      .object({
        text: z.string().min(1).max(4000),
        /** Set by main when the text is the transcript it just made (D-076): Speech to Text's language and confidence. */
        voice: z.object({ language: z.string().max(35).nullable(), probability: z.number().min(0).max(1).nullable() }).strict().optional(),
      })
      .strict(),
  }),
  z.object({ method: z.literal('task.control'), params: z.object({ taskId: TaskId, action: z.enum(['pause', 'resume', 'cancel']) }).strict() }),
  z.object({ method: z.literal('prefs.update'), params: PreferencesPatch }),
  z.object({ method: z.literal('task.resolve'), params: z.object({ taskId: TaskId, choice: z.string().regex(/^[a-z_]{2,32}$/) }).strict() }),
  z.object({ method: z.literal('routines.update'), params: RoutineOp }),
  z.object({ method: z.literal('routines.run'), params: z.object({ id: RoutineId }).strict() }),
  /** Focus guard (D-074): what's on screen → a directive; Settings changes; the block screen's unlock buttons. */
  z.object({ method: z.literal('focus.observe'), params: FocusObservation }),
  z.object({ method: z.literal('focus.update'), params: FocusOp }),
  z.object({ method: z.literal('focus.allow'), params: FocusAllow }),
]);
export type RuntimeRequest = z.infer<typeof RuntimeRequest>;

export const MainToRuntime = z.discriminatedUnion('type', [
  z.object({ type: z.literal('request'), id: z.number().int().nonnegative(), request: RuntimeRequest }),
  z.object({ type: z.literal('desktop.response'), id: z.number().int().nonnegative(), result: DesktopResult }),
  z.object({ type: z.literal('desktop.resolved'), id: z.number().int().nonnegative(), result: ResolveResult }),
  z.object({ type: z.literal('google.response'), id: z.number().int().nonnegative(), result: GoogleOpResult }),
  z.object({ type: z.literal('messages.response'), id: z.number().int().nonnegative(), result: WakeSendResult }),
  z.object({ type: z.literal('model.response'), id: z.number().int().nonnegative(), result: ModelResult }),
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
  z.object({ type: z.literal('desktop.resolve'), id: z.number().int().nonnegative(), request: ResolveRequest }),
  z.object({ type: z.literal('google.request'), id: z.number().int().nonnegative(), op: GoogleOp }),
  z.object({ type: z.literal('messages.request'), id: z.number().int().nonnegative(), request: WakeSendRequest }),
  z.object({ type: z.literal('model.request'), id: z.number().int().nonnegative(), request: ModelRequest }),
]);
export type RuntimeToMain = z.infer<typeof RuntimeToMain>;
