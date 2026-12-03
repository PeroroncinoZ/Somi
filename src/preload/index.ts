/**
 * Sandboxed preload. Exposes a small, fixed API — never ipcRenderer itself.
 * Sandboxed preloads may only require 'electron', so this file uses
 * type-only imports from shared code. Main validates every payload.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { IpcChannel, IpcResult } from '../shared/ipc';
import type { SomiApi } from './api';

const invoke = (channel: IpcChannel, payload: unknown = {}) => ipcRenderer.invoke(channel, payload) as Promise<IpcResult>;

const subscribe = (channel: 'state:changed' | 'ui:open-tab' | 'ui:focus-task' | 'companion:pointer', cb: (value: unknown) => void) => {
  const listener = (_e: IpcRendererEvent, value: unknown) => cb(value);
  ipcRenderer.on(channel, listener);
  return () => void ipcRenderer.removeListener(channel, listener);
};

const api: SomiApi = {
  getState: () => invoke('state:get'),
  sendChat: (text) => invoke('chat:send', { text }),
  controlTask: (taskId, action) => invoke('task:control', { taskId, action }),
  updatePreferences: (patch) => invoke('prefs:update', patch),
  setDisplayMode: (mode) => invoke('display:set-mode', { mode }),
  setShortcut: (accelerator) => invoke('shortcut:set', { accelerator }),
  openChat: () => invoke('window:open-chat'),
  resolveTask: (taskId, choice) => invoke('task:resolve', { taskId, choice }),
  importGoogleClient: () => invoke('google:import-client'),
  connectGoogle: () => invoke('google:connect'),
  disconnectGoogle: () => invoke('google:disconnect'),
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
};

contextBridge.exposeInMainWorld('somi', api);
