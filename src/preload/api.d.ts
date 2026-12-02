import type { IpcResult } from '../shared/ipc';
import type { DisplayMode, PreferencesPatch } from '../shared/schemas';

/** The only surface the renderer has into the app (window.somi). */
export interface SomiApi {
  getState(): Promise<IpcResult>;
  sendChat(text: string): Promise<IpcResult>;
  controlTask(taskId: string, action: 'pause' | 'resume' | 'cancel'): Promise<IpcResult>;
  updatePreferences(patch: PreferencesPatch): Promise<IpcResult>;
  setDisplayMode(mode: DisplayMode): Promise<IpcResult>;
  setShortcut(accelerator: string): Promise<IpcResult>;
  openChat(): Promise<IpcResult>;
  resolveTask(taskId: string, choice: string): Promise<IpcResult>;
  /** Opens a file picker in main; the file's contents never reach the renderer. */
  importGoogleClient(): Promise<IpcResult>;
  connectGoogle(): Promise<IpcResult>;
  disconnectGoogle(): Promise<IpcResult>;
  checkSheet(spreadsheet: string, sheetName: string | null): Promise<IpcResult>;
  relaunch(): Promise<IpcResult>;
  onState(cb: (state: unknown) => void): () => void;
  onOpenTab(cb: (tab: unknown) => void): () => void;
}

declare global {
  interface Window {
    somi: SomiApi;
  }
}
