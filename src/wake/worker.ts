/**
 * Wake-word detector utility process (D-068). Receives 16 kHz frames from the
 * companion window over a MessagePort, feeds them to the local keyword
 * spotter, and tells main only "detected". Frames are dropped as soon as they
 * are decoded: no audio is kept, logged, written or sent anywhere. This file
 * imports no network module.
 */
import { createRequire } from 'node:module';
import { MainToWake, type WakeToMain } from './protocol';
import { WakeSpotter, type SherpaModule } from './spotter';

interface PortLike {
  on(event: 'message', listener: (e: { data: unknown }) => void): void;
  start(): void;
  close(): void;
}
interface ParentPort {
  on(event: 'message', listener: (e: { data: unknown; ports: PortLike[] }) => void): void;
  postMessage(msg: WakeToMain): void;
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort;
const post = (msg: WakeToMain) => parent.postMessage(msg);

let spotter: WakeSpotter | null = null;
let port: PortLike | null = null;

function loadSherpa(): SherpaModule {
  // Loaded at runtime (a native N-API addon with its dylibs beside it; no DYLD_LIBRARY_PATH needed).
  const require = createRequire(__filename);
  return require('sherpa-onnx-node') as SherpaModule;
}

parent.on('message', (e) => {
  const parsed = MainToWake.safeParse(e.data);
  if (!parsed.success) return;
  const msg = parsed.data;
  if (msg.type === 'start') {
    try {
      spotter = new WakeSpotter(loadSherpa(), msg.modelDir, msg.sensitivity);
      post({ type: 'ready' });
    } catch (err) {
      spotter = null;
      post({ type: 'error', message: `The wake-word detector could not start: ${String((err as Error)?.message ?? err).slice(0, 300)}` });
    }
  } else if (msg.type === 'port') {
    port?.close();
    port = e.ports[0] ?? null;
    if (!port) return;
    port.on('message', (m) => {
      if (spotter?.accept(m.data)) post({ type: 'detected' });
    });
    port.start();
  } else {
    spotter?.reset();
  }
});
