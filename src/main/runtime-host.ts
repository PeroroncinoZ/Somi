import { utilityProcess, type UtilityProcess } from 'electron';
import { RuntimeToMain, type MainToRuntime, type RuntimeRequest } from '../shared/runtime-protocol';
import type { RuntimeSnapshot } from '../shared/schemas';
import type { DesktopExecutor } from './desktop-tools';
import type { ResolveResult } from '../shared/desktop';
import type { GoogleOpResult } from '../shared/muse';
import type { WakeSendResult } from '../shared/messages';
import type { ModelResult } from '../shared/model';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

/**
 * Owns the task-runtime utility process. Main never touches the database; it
 * forwards validated requests and relays snapshots to windows.
 */
export class RuntimeHost {
  private child: UtilityProcess | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private stopping = false;
  private restarts = 0;
  available = false;
  error: string | null = null;
  lastSnapshot: RuntimeSnapshot | null = null;

  constructor(
    private readonly entry: string,
    private readonly dataDir: string,
    private readonly desktop: DesktopExecutor,
    private readonly google: { execute(op: unknown): Promise<GoogleOpResult> },
    private readonly messages: { send(request: unknown): Promise<WakeSendResult> },
    private readonly model: { call(request: unknown): Promise<ModelResult> },
    private readonly onSnapshot: (s: RuntimeSnapshot) => void,
    private readonly onStatus: () => void,
  ) {}

  start(): Promise<void> {
    return new Promise((resolveReady) => {
      const child = utilityProcess.fork(this.entry, [], {
        serviceName: 'Somi Task Runtime',
        env: { ...process.env, SOMI_DATA_DIR: this.dataDir },
        stdio: 'inherit',
      });
      this.child = child;
      child.on('message', (raw: unknown) => {
        const parsed = RuntimeToMain.safeParse(raw);
        if (!parsed.success) return;
        const msg = parsed.data;
        switch (msg.type) {
          case 'ready':
            this.available = true;
            this.error = null;
            this.onStatus();
            resolveReady();
            break;
          case 'fatal':
            this.available = false;
            this.error = msg.error;
            this.onStatus();
            resolveReady();
            break;
          case 'snapshot':
            this.lastSnapshot = msg.snapshot;
            this.onSnapshot(msg.snapshot);
            break;
          case 'response': {
            const p = this.pending.get(msg.id);
            if (!p) break;
            clearTimeout(p.timer);
            this.pending.delete(msg.id);
            if (msg.ok) p.resolve(msg.result);
            else p.reject(new Error(msg.error ?? 'Runtime error'));
            break;
          }
          case 'desktop.request':
            void this.desktop.execute(msg.request).then((result) => this.post({ type: 'desktop.response', id: msg.id, result }));
            break;
          case 'desktop.resolve':
            void this.desktop
              .resolve(msg.request)
              .catch((): ResolveResult => ({ kind: 'none', reason: "I couldn't read the list of installed apps." }))
              .then((result) => this.post({ type: 'desktop.resolved', id: msg.id, result }));
            break;
          case 'google.request':
            void this.google
              .execute(msg.op)
              .catch((): GoogleOpResult => ({ ok: false, code: 'network', message: 'Google request failed in main.' }))
              .then((result) => this.post({ type: 'google.response', id: msg.id, result }));
            break;
          case 'model.request':
            void this.model
              .call(msg.request)
              .catch((): ModelResult => ({ ok: false, code: 'server', message: 'The model call failed unexpectedly in main.' }))
              .then((result) => this.post({ type: 'model.response', id: msg.id, result }));
            break;
          case 'messages.request':
            void this.messages
              .send(msg.request)
              .catch((): WakeSendResult => ({ ok: false, code: 'uncertain', message: 'The send failed unexpectedly in main.' }))
              .then((result) => this.post({ type: 'messages.response', id: msg.id, result }));
            break;
          case 'stopped':
            break;
        }
      });
      child.on('exit', (code) => {
        this.child = null;
        this.available = false;
        for (const p of this.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error('Task runtime exited'));
        }
        this.pending.clear();
        if (!this.stopping) {
          this.error = `Task runtime exited unexpectedly (code ${code}).`;
          this.onStatus();
          if (this.restarts < 3) {
            this.restarts += 1;
            setTimeout(() => void this.start(), 1000);
          }
        }
        resolveReady();
      });
    });
  }

  request<T = unknown>(request: RuntimeRequest, timeoutMs = 10_000): Promise<T> {
    if (!this.child || !this.available) return Promise.reject(new Error(this.error ?? 'Task runtime is not running'));
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Task runtime did not respond'));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.post({ type: 'request', id, request });
    });
  }

  /** Asks the runtime to stop scheduling and close the database, then exits it. */
  async shutdown(timeoutMs = 3000): Promise<void> {
    this.stopping = true;
    const child = this.child;
    if (!child) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, timeoutMs);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.on('message', (raw: unknown) => {
        const parsed = RuntimeToMain.safeParse(raw);
        if (parsed.success && parsed.data.type === 'stopped') child.kill();
      });
      this.post({ type: 'shutdown' });
    });
  }

  private post(msg: MainToRuntime): void {
    this.child?.postMessage(msg);
  }
}
