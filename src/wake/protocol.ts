/** Main ⇄ wake-detector utility process messages (D-068). Audio never travels here: it comes over the companion's MessagePort. */
import { z } from 'zod';
import { WakeSensitivity } from '../shared/wake';

export const MainToWake = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), modelDir: z.string().min(1), sensitivity: WakeSensitivity }),
  /** Accompanied by one transferred MessagePort: the companion window's frame channel (replaces any earlier one). */
  z.object({ type: z.literal('port') }),
  z.object({ type: z.literal('reset') }),
]);
export type MainToWake = z.infer<typeof MainToWake>;

export const WakeToMain = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('detected') }),
  z.object({ type: z.literal('error'), message: z.string().max(500) }),
]);
export type WakeToMain = z.infer<typeof WakeToMain>;
