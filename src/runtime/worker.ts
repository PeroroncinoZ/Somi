/**
 * Task-runtime entry point, run in an Electron utility process (a Node
 * process separate from main and the renderer). It is the only database
 * writer. Messages from main are validated before use.
 */
import type {} from 'electron'; // types for process.parentPort only
import { MainToRuntime, type RuntimeToMain } from '../shared/runtime-protocol';
import type { DesktopRequest, DesktopResult, ResolveRequest, ResolveResult } from '../shared/desktop';
import type { GoogleOp, GoogleOpResult } from '../shared/muse';
import type { MessagesBridge, WakeSendRequest, WakeSendResult } from '../shared/messages';
import type { ModelBridge, ModelRequest, ModelResult } from '../shared/model';
import { createRuntime, type Runtime } from './runtime';
import { installNetworkGuard } from './network-guard';
import { sanitizeError } from './engine';

const port = process.parentPort;
const send = (msg: RuntimeToMain) => port.postMessage(msg);

installNetworkGuard();

const dataDir = process.env.SOMI_DATA_DIR;
let runtime: Runtime | null = null;
let desktopSeq = 0;
const pendingDesktop = new Map<number, (r: DesktopResult) => void>();
const pendingResolve = new Map<number, (r: ResolveResult) => void>();
let googleSeq = 0;
const pendingGoogle = new Map<number, (r: GoogleOpResult) => void>();
let messagesSeq = 0;
const pendingMessages = new Map<number, (r: WakeSendResult) => void>();
let modelSeq = 0;
const pendingModel = new Map<number, (r: ModelResult) => void>();
let snapshotQueued = false;

function queueSnapshot(): void {
  if (snapshotQueued || !runtime) return;
  snapshotQueued = true;
  queueMicrotask(() => {
    snapshotQueued = false;
    if (!runtime) return;
    try {
      send({ type: 'snapshot', snapshot: runtime.engine.snapshot() });
    } catch (err) {
      console.error(`[somi-runtime] snapshot failed: ${sanitizeError(err)}`);
    }
  });
}

const desktop = {
  execute(request: DesktopRequest): Promise<DesktopResult> {
    const id = ++desktopSeq;
    return new Promise<DesktopResult>((resolve) => {
      const timer = setTimeout(() => {
        pendingDesktop.delete(id);
        resolve({ ok: false, error: 'Desktop tool timed out.' });
      }, 15_000);
      pendingDesktop.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      send({ type: 'desktop.request', id, request });
    });
  },
  resolve(request: ResolveRequest): Promise<ResolveResult> {
    const id = ++desktopSeq;
    return new Promise<ResolveResult>((resolve) => {
      const timer = setTimeout(() => {
        pendingResolve.delete(id);
        resolve({ kind: 'none', reason: "Main didn't answer in time, so I couldn't check the installed apps." });
      }, 15_000);
      pendingResolve.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      send({ type: 'desktop.resolve', id, request });
    });
  },
};

/** Google operations are executed by main, which holds the credentials. */
const google = {
  execute(op: GoogleOp): Promise<GoogleOpResult> {
    const id = ++googleSeq;
    return new Promise<GoogleOpResult>((resolve) => {
      const timer = setTimeout(() => {
        pendingGoogle.delete(id);
        resolve({ ok: false, code: 'timeout', message: 'Main did not answer the Google request in time.' });
      }, 60_000);
      pendingGoogle.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      send({ type: 'google.request', id, op });
    });
  },
};

/** iMessage sends are executed by main. A missing answer is uncertain, never "not sent". */
const messages: MessagesBridge = {
  send(request: WakeSendRequest): Promise<WakeSendResult> {
    const id = ++messagesSeq;
    return new Promise<WakeSendResult>((resolve) => {
      const timer = setTimeout(() => {
        pendingMessages.delete(id);
        resolve({ ok: false, code: 'uncertain', message: 'Main did not report the send result in time.' });
      }, 150_000);
      pendingMessages.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      send({ type: 'messages.request', id, request });
    });
  },
};

/** Model calls are executed by main, which holds the API key. */
const model: ModelBridge = {
  call(request: ModelRequest): Promise<ModelResult> {
    const id = ++modelSeq;
    return new Promise<ModelResult>((resolve) => {
      const timer = setTimeout(() => {
        pendingModel.delete(id);
        resolve({ ok: false, code: 'network', message: 'Main did not answer the model request in time.' });
      }, 90_000);
      pendingModel.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      send({ type: 'model.request', id, request });
    });
  },
};

try {
  if (!dataDir) throw new Error('SOMI_DATA_DIR is not set');
  runtime = createRuntime({ dataDir, desktop, google, messages, model, forceDemo: process.env.SOMI_FORCE_DEMO === '1', onChange: queueSnapshot });
  runtime.start();
  send({ type: 'ready' });
  queueSnapshot();
} catch (err) {
  send({ type: 'fatal', error: sanitizeError(err) });
}

port.on('message', async (event: { data: unknown }) => {
  const parsed = MainToRuntime.safeParse(event.data);
  if (!parsed.success) return; // drop malformed messages
  const msg = parsed.data;
  if (msg.type === 'shutdown') {
    await runtime?.close();
    runtime = null;
    send({ type: 'stopped' });
    return;
  }
  if (msg.type === 'desktop.response') {
    pendingDesktop.get(msg.id)?.(msg.result);
    pendingDesktop.delete(msg.id);
    return;
  }
  if (msg.type === 'desktop.resolved') {
    pendingResolve.get(msg.id)?.(msg.result);
    pendingResolve.delete(msg.id);
    return;
  }
  if (msg.type === 'google.response') {
    pendingGoogle.get(msg.id)?.(msg.result);
    pendingGoogle.delete(msg.id);
    return;
  }
  if (msg.type === 'model.response') {
    pendingModel.get(msg.id)?.(msg.result);
    pendingModel.delete(msg.id);
    return;
  }
  if (msg.type === 'messages.response') {
    pendingMessages.get(msg.id)?.(msg.result);
    pendingMessages.delete(msg.id);
    return;
  }
  if (!runtime) {
    send({ type: 'response', id: msg.id, ok: false, error: 'Runtime unavailable' });
    return;
  }
  try {
    const { engine } = runtime;
    const req = msg.request;
    let result: unknown;
    switch (req.method) {
      case 'snapshot':
        result = engine.snapshot();
        break;
      case 'chat.send':
        result = await engine.handleChat(req.params.text, req.params.voice ? { voice: req.params.voice } : {});
        break;
      case 'task.control':
        engine.control(req.params.taskId, req.params.action);
        result = null;
        break;
      case 'prefs.update':
        result = engine.updatePreferences(req.params);
        break;
      case 'task.resolve':
        engine.resolve(req.params.taskId, req.params.choice);
        result = null;
        break;
      case 'routines.update':
        result = engine.routines(req.params);
        break;
      case 'routines.run':
        result = await engine.runRoutine(req.params.id);
        break;
      case 'focus.observe':
        result = await engine.focus.observe(req.params);
        break;
      case 'focus.update':
        result = engine.focus.apply(req.params);
        break;
      case 'focus.allow':
        result = engine.focus.allow(req.params);
        break;
    }
    send({ type: 'response', id: msg.id, ok: true, result });
  } catch (err) {
    send({ type: 'response', id: msg.id, ok: false, error: sanitizeError(err) });
  }
});
