/**
 * Sandboxed preload. Exposes a small, fixed API — never ipcRenderer itself.
 * Sandboxed preloads may only require 'electron', so this file uses
 * type-only imports from shared code. Main validates every payload.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { IpcChannel, IpcResult } from '../shared/ipc';
import type { SomiApi } from './api';

const invoke = (channel: IpcChannel, payload: unknown = {}) => ipcRenderer.invoke(channel, payload) as Promise<IpcResult>;

const subscribe = (
  channel: 'state:changed' | 'ui:open-tab' | 'ui:focus-task' | 'companion:pointer' | 'voice:ptt' | 'voice:play' | 'voice:stop-playback' | 'wake:control',
  cb: (value: unknown) => void,
) => {
  const listener = (_e: IpcRendererEvent, value: unknown) => cb(value);
  ipcRenderer.on(channel, listener);
  return () => void ipcRenderer.removeListener(channel, listener);
};

/**
 * "Hey Somi" (D-068): main hands this window one end of a MessageChannel whose
 * other end is the local wake-word detector. Frames go straight there (main
 * never sees them). Only the companion window ever receives a port.
 */
let wakePort: MessagePort | null = null;
ipcRenderer.on('wake:port', (e: IpcRendererEvent) => {
  wakePort?.close();
  wakePort = e.ports[0] ?? null;
});
const MAX_WAKE_FRAME = 4800;
/** The latest microphone instruction, replayed to a late subscriber (the page may mount after main sent it). */
let lastWakeMic: unknown = null;
ipcRenderer.on('wake:control', (_e: IpcRendererEvent, v: unknown) => {
  if (typeof v === 'object' && v !== null && (v as { action?: unknown }).action === 'mic') lastWakeMic = v;
});

/** Runtime character art the packaged app found (main passes the file stems at launch; D-034, M7). */
const artArg = process.argv.find((a) => a.startsWith('--somi-art='));
const artStems = Object.freeze(
  (artArg?.slice('--somi-art='.length).split(',') ?? []).filter((s) => /^[a-z0-9][a-z0-9-]{0,40}$/.test(s)),
);

const api: SomiApi = {
  artStems,
  getState: () => invoke('state:get'),
  sendChat: (text) => invoke('chat:send', { text }),
  controlTask: (taskId, action) => invoke('task:control', { taskId, action }),
  updatePreferences: (patch) => invoke('prefs:update', patch),
  updateRoutines: (op) => invoke('routines:update', op),
  runRoutine: (id) => invoke('routines:run', { id }),
  updateFocus: (op) => invoke('focus:update', op),
  focusBlock: (action) => invoke('focus:block', action),
  setDisplayMode: (mode) => invoke('display:set-mode', { mode }),
  setShortcut: (accelerator) => invoke('shortcut:set', { accelerator }),
  openChat: () => invoke('window:open-chat'),
  resolveTask: (taskId, choice) => invoke('task:resolve', { taskId, choice }),
  importGoogleClient: () => invoke('google:import-client'),
  connectGoogle: () => invoke('google:connect'),
  disconnectGoogle: () => invoke('google:disconnect'),
  setSpotifyClient: (clientId) => invoke('spotify:set-client', { clientId }),
  connectSpotify: () => invoke('spotify:connect'),
  disconnectSpotify: (forgetClient) => invoke('spotify:disconnect', { forgetClient }),
  checkSheet: (spreadsheet, sheetName) => invoke('muse:check-sheet', { spreadsheet, sheetName }),
  relaunch: () => invoke('app:relaunch'),
  importModelKey: () => invoke('model:import-key'),
  clearModelKey: () => invoke('model:clear-key'),
  checkHeadsUpTab: (tabName) => invoke('headsups:check-tab', { tabName }),
  onState: (cb) => subscribe('state:changed', cb),
  onOpenTab: (cb) => subscribe('ui:open-tab', cb),
  openTask: (taskId) => invoke('task:open', { taskId }),
  dismissCallout: (id) => invoke('callout:dismiss', { id }),
  onFocusTask: (cb) => subscribe('ui:focus-task', cb),
  companionDrag: (phase, x, y) => invoke('companion:drag', { phase, x, y }),
  companionHit: (over) => invoke('companion:hit', { over }),
  untuck: () => invoke('companion:untuck'),
  jumpToEdge: (animate) => invoke('companion:jump', { animate }),
  onPointer: (cb) => subscribe('companion:pointer', cb),
  bubbleLayout: (height) => invoke('bubble:layout', { height }),
  composeBubble: (open) => invoke('bubble:compose', { open }),
  voiceBegin: () => invoke('voice:begin', { source: 'button' }),
  voiceTranscribe: (sessionId, audio, mime, durationMs) => invoke('voice:transcribe', { sessionId, audio, mime, durationMs }),
  voiceCancel: (sessionId) => invoke('voice:cancel', { sessionId }),
  voiceStop: () => invoke('voice:stop'),
  voicePlayback: (id, state) => invoke('voice:playback', { id, state }),
  importVoiceKey: () => invoke('voice:import-key'),
  clearVoiceKey: () => invoke('voice:clear-key'),
  testVoiceKey: () => invoke('voice:test-key'),
  listVoices: () => invoke('voice:list-voices'),
  setPttShortcut: (accelerator) => invoke('voice:set-ptt', { accelerator }),
  previewVoice: () => invoke('voice:preview'),
  desktopApps: () => invoke('desktop:apps'),
  refreshDesktopApps: () => invoke('desktop:refresh-apps'),
  openSetup: () => invoke('setup:open'),
  closeSetup: () => invoke('setup:close'),
  openSettings: () => invoke('window:open-settings'),
  setLaunchAtLogin: (open) => invoke('app:set-login-item', { open }),
  exportDiagnostics: () => invoke('app:export-diagnostics'),
  deleteAllData: () => invoke('app:delete-all-data'),
  setWakeWord: (settings) => invoke('wake:set', settings),
  onWakeControl: (cb) => {
    const off = subscribe('wake:control', cb);
    if (lastWakeMic) cb(lastWakeMic);
    return off;
  },
  wakeFeed: (samples) => {
    if (!wakePort || !(samples instanceof Float32Array) || samples.length === 0 || samples.length > MAX_WAKE_FRAME) return false;
    wakePort.postMessage(samples); // copied: a port to a utility process can't take transferred ArrayBuffers
    return true;
  },
  onVoicePtt: (cb) => subscribe('voice:ptt', cb),
  onVoicePlay: (cb) => subscribe('voice:play', cb),
  onVoiceStop: (cb) => subscribe('voice:stop-playback', () => cb()),
};

contextBridge.exposeInMainWorld('somi', api);
