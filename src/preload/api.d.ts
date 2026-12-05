import type { IpcResult } from '../shared/ipc';
import type { DisplayMode, PreferencesPatch } from '../shared/schemas';
import type { RoutineOp } from '../shared/routines';
import type { BlockAction, FocusOp } from '../shared/focus';

/** The only surface the renderer has into the app (window.somi). */
export interface SomiApi {
  /** Character art files available at runtime (art-free packaged build only; M7). */
  readonly artStems: readonly string[];
  getState(): Promise<IpcResult>;
  sendChat(text: string): Promise<IpcResult>;
  controlTask(taskId: string, action: 'pause' | 'resume' | 'cancel'): Promise<IpcResult>;
  updatePreferences(patch: PreferencesPatch): Promise<IpcResult>;
  /** Settings → Routines: save (approves exactly the shown steps), enable, delete, deadline. */
  updateRoutines(op: RoutineOp): Promise<IpcResult>;
  /** Runs a saved routine now (it still needs its approval). */
  runRoutine(id: string): Promise<IpcResult>;
  /** Settings → Focus (D-074): the runtime refuses loosening during a focus session. */
  updateFocus(op: FocusOp): Promise<IpcResult>;
  /** The blocking screen's buttons. */
  focusBlock(action: BlockAction): Promise<IpcResult>;
  setDisplayMode(mode: DisplayMode): Promise<IpcResult>;
  setShortcut(accelerator: string): Promise<IpcResult>;
  openChat(): Promise<IpcResult>;
  resolveTask(taskId: string, choice: string): Promise<IpcResult>;
  /** Opens a file picker in main; the file's contents never reach the renderer. */
  importGoogleClient(): Promise<IpcResult>;
  connectGoogle(): Promise<IpcResult>;
  disconnectGoogle(): Promise<IpcResult>;
  setSpotifyClient(clientId: string): Promise<IpcResult>;
  connectSpotify(): Promise<IpcResult>;
  disconnectSpotify(forgetClient: boolean): Promise<IpcResult>;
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
  /** Voice (M6). Mic button: asks main to arm a capture session (main decides). */
  voiceBegin(): Promise<IpcResult>;
  /** Sends one recording (in memory) for transcription; main drops it afterwards. */
  voiceTranscribe(sessionId: string, audio: Uint8Array, mime: string, durationMs: number): Promise<IpcResult>;
  voiceCancel(sessionId: string | null): Promise<IpcResult>;
  /** Stop speaking now. */
  voiceStop(): Promise<IpcResult>;
  voicePlayback(id: string, state: 'ended' | 'error'): Promise<IpcResult>;
  /** Reads the ElevenLabs key from the clipboard in main; the key never reaches the renderer. */
  importVoiceKey(): Promise<IpcResult>;
  clearVoiceKey(): Promise<IpcResult>;
  testVoiceKey(): Promise<IpcResult>;
  listVoices(): Promise<IpcResult>;
  setPttShortcut(accelerator: string): Promise<IpcResult>;
  /** Speaks a fixed sample sentence with the chosen voice and model. */
  previewVoice(): Promise<IpcResult>;
  /** Settings → Desktop: { count, scannedAt, browsers: { name, privateWindows }[], defaultBrowser }. */
  desktopApps(): Promise<IpcResult>;
  /** Rescans the application folders, then returns the same view. */
  refreshDesktopApps(): Promise<IpcResult>;
  /** M7: the setup checklist window. */
  openSetup(): Promise<IpcResult>;
  closeSetup(): Promise<IpcResult>;
  /** Opens the chat window on Settings. */
  openSettings(): Promise<IpcResult>;
  /** Installed app only: open Somi at login. */
  setLaunchAtLogin(open: boolean): Promise<IpcResult>;
  /** Main asks where to save and writes a sanitized zip. */
  exportDiagnostics(): Promise<IpcResult>;
  /** Main confirms in a native dialog, wipes the data folder and restarts Somi. */
  deleteAllData(): Promise<IpcResult>;
  /** "Hey Somi" (D-068): saves the setting; turning it on may show the macOS microphone prompt. */
  setWakeWord(settings: { enabled: boolean; sensitivity: 'low' | 'medium' | 'high'; explained: boolean }): Promise<IpcResult>;
  /** Companion window: main opens/closes the wake-word microphone, starts/stops feeding, plays the chime. */
  onWakeControl(cb: (e: unknown) => void): () => void;
  /** Companion window: one 16 kHz frame to the local detector (false when there's no detector channel). */
  wakeFeed(samples: Float32Array): boolean;
  onVoicePtt(cb: (e: unknown) => void): () => void;
  onVoicePlay(cb: (e: unknown) => void): () => void;
  onVoiceStop(cb: () => void): () => void;
}

declare global {
  interface Window {
    somi: SomiApi;
  }
}
