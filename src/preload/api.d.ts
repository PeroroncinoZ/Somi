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
  importModelKey(): Promise<IpcResult>;
  clearModelKey(): Promise<IpcResult>;
  checkHeadsUpTab(tabName: string): Promise<IpcResult>;
  onState(cb: (state: unknown) => void): () => void;
  onOpenTab(cb: (tab: unknown) => void): () => void;
  /** Opens chat on the Tasks tab with this task highlighted (callout or notice click). */
  openTask(taskId: string): Promise<IpcResult>;
  /** Hides the callout banner; with an id, also clears that chat notice. */
  dismissCallout(id: string | null): Promise<IpcResult>;
  onFocusTask(cb: (taskId: unknown) => void): () => void;
  /** Drag the companion; resolves { moved } on 'end' (false → treat as a click). */
  companionDrag(phase: 'start' | 'move' | 'end', x: number, y: number): Promise<IpcResult>;
  companionHit(over: boolean): Promise<IpcResult>;
  /** Bring Somi back out after it tucked itself into the screen edge. */
  untuck(): Promise<IpcResult>;
  /** Double-click: leap to the nearest screen edge and switch to Compact. Resolves after landing. */
  jumpToEdge(animate: boolean): Promise<IpcResult>;
  /** Pointer offset from the companion (screen px), for the head turn. Only position, nothing else. */
  onPointer(cb: (p: unknown) => void): () => void;
  /** Speech-bubble window only: the height its bubbles need (0 hides it). */
  bubbleLayout(height: number): Promise<IpcResult>;
  /** Opens (focusing the type-here bubble) or closes speech-bubble chat input. */
  composeBubble(open: boolean): Promise<IpcResult>;
}

declare global {
  interface Window {
    somi: SomiApi;
  }
}
