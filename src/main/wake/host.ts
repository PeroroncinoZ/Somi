/**
 * Owns the wake-word detector utility process (D-068). Started only while
 * "Hey Somi" is on and available; stopped (killed) when it's turned off.
 * Frames go companion window → detector over a MessageChannel created here;
 * main hands out the two ports and never reads a frame.
 */
import { MessageChannelMain, utilityProcess, type UtilityProcess, type WebContents } from 'electron';
import type { WakeSensitivity } from '../../shared/wake';
import { IPC_EVENT_WAKE_PORT } from '../../shared/wake';
import { WakeToMain, type MainToWake } from '../../wake/protocol';

export interface WakeDetector {
  /** Starts the process if needed and (re)loads the spotter with this sensitivity. */
  start(sensitivity: WakeSensitivity): void;
  /** Kills the process: no detector, no ports. */
  stop(): void;
  /** A fresh frame channel between this window and the detector (the old one closes). */
  connect(webContentsId: number): void;
  /** Forget partial audio state (after a pause). */
  reset(): void;
  /** OS process id while running (for the CPU readout). */
  readonly pid: number | null;
}

export interface WakeDetectorEvents {
  onDetected(): void;
  onProblem(message: string): void;
}

export class WakeDetectorHost implements WakeDetector {
  private child: UtilityProcess | null = null;
  private spawned = false;
  /** Messages posted before the process has spawned. */
  private queue: [MainToWake, Electron.MessagePortMain[] | undefined][] = [];
  private stopping = false;

  constructor(
    private readonly entry: string,
    private readonly modelDir: string,
    private readonly fromId: (id: number) => WebContents | undefined,
    private readonly events: WakeDetectorEvents,
  ) {}

  get pid(): number | null {
    return this.child?.pid ?? null;
  }

  private post(msg: MainToWake, transfer?: Electron.MessagePortMain[]): void {
    if (!this.child) return;
    if (this.spawned) this.child.postMessage(msg, transfer);
    else this.queue.push([msg, transfer]);
  }

  start(sensitivity: WakeSensitivity): void {
    if (process.platform !== 'darwin') {
      this.events.onProblem("'Hey Somi' runs on macOS only.");
      return;
    }
    if (!this.child) {
      this.stopping = false;
      const child = utilityProcess.fork(this.entry, [], { serviceName: 'Somi Wake Word', stdio: 'ignore' });
      this.child = child;
      this.spawned = false;
      this.queue = [];
      child.once('spawn', () => {
        if (this.child !== child) return;
        this.spawned = true;
        for (const [msg, transfer] of this.queue.splice(0)) child.postMessage(msg, transfer);
      });
      child.on('message', (raw: unknown) => {
        const parsed = WakeToMain.safeParse(raw);
        if (!parsed.success || this.child !== child) return;
        if (parsed.data.type === 'detected') this.events.onDetected();
        else if (parsed.data.type === 'error') this.events.onProblem(parsed.data.message);
      });
      child.on('exit', () => {
        if (this.child !== child) return;
        this.child = null;
        if (!this.stopping) this.events.onProblem('The wake-word detector stopped unexpectedly. Turn "Hey Somi" off and on to restart it.');
      });
    }
    this.post({ type: 'start', modelDir: this.modelDir, sensitivity });
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    this.stopping = true;
    for (const [, transfer] of this.queue.splice(0)) transfer?.forEach((p) => p.close());
    child?.kill();
  }

  connect(webContentsId: number): void {
    const wc = this.fromId(webContentsId);
    if (!this.child || !wc || wc.isDestroyed()) return;
    const { port1, port2 } = new MessageChannelMain();
    this.post({ type: 'port' }, [port2]);
    wc.postMessage(IPC_EVENT_WAKE_PORT, null, [port1]);
  }

  reset(): void {
    this.post({ type: 'reset' });
  }
}
