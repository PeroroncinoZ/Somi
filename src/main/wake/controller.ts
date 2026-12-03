/**
 * "Hey Somi" (M8 Part 2, D-068). Ordinary code decides when the wake-word
 * microphone is open and when frames reach the detector (decideWake), and
 * what a detection does: a chime, then the same capture session push-to-talk
 * uses, recorded by the companion until the user stops talking. Detections
 * while paused, within WAKE_DEBOUNCE_MS of the last one, or while Somi is
 * speaking (plus a short tail) are ignored, so Somi can't wake itself.
 */
import {
  decideWake,
  WAKE_DEBOUNCE_MS,
  WAKE_SPEECH_TAIL_MS,
  type WakeControlEvent,
  type WakeDecision,
  type WakeInputs,
  type WakeSensitivity,
  type WakeShellStatus,
  type WakeWordSettings,
} from '../../shared/wake';
import type { WakeDetector } from './host';

export interface WakeControllerDeps {
  settings(): WakeWordSettings;
  voiceMode(): WakeInputs['voiceMode'];
  mic(): WakeInputs['mic'];
  hidden(): boolean;
  /** The companion window's webContents id (it hosts the stream), or null. */
  listenerWindow(): number | null;
  voice(): { capturing: boolean; speaking: boolean };
  detector: WakeDetector;
  /** main → the companion window. */
  send(webContentsId: number, e: WakeControlEvent): void;
  /** The permission handler lets this window (or none) open an audio stream for the wake word. */
  allowMic(webContentsId: number | null): void;
  /** Starts the wake capture session in that window (VoiceController.onWake). */
  wake(webContentsId: number): Promise<boolean>;
  /** Something visible changed: publish state. */
  onChange(): void;
  now(): number;
  setTimer?(fn: () => void, ms: number): { cancel(): void };
  /** Tests only (unpackaged): Chromium's fake microphone stands in for the real one. */
  fakeMic?: boolean;
}

const defaultTimer = (fn: () => void, ms: number) => {
  const t = setTimeout(fn, ms);
  return { cancel: () => clearTimeout(t) };
};

export class WakeController {
  private locked = false;
  private asleep = false;
  private problem: string | null = null;
  private problemFor: { sensitivity: WakeSensitivity } | null = null;
  private detectorFor: WakeSensitivity | null = null;
  private micWindow: number | null = null;
  private feeding: boolean | null = null;
  private wasSpeaking = false;
  private tailUntil = 0;
  private tailTimer: { cancel(): void } | null = null;
  private lastDetection = Number.NEGATIVE_INFINITY;
  private decision: WakeDecision = { state: 'off', reason: null, micOpen: false, feed: false };
  private cpu: WakeShellStatus['cpu'] = null;
  /** Detections that were ignored (paused, debounced, speaking). Tests read it. */
  ignored = 0;

  constructor(private readonly deps: WakeControllerDeps) {}

  /** Re-evaluates and applies: detector process, microphone stream, feeding. Idempotent; main calls it before every publish. */
  update(): WakeShellStatus {
    const d = this.deps;
    const settings = d.settings();
    const now = d.now();
    const v = d.voice();
    if (this.wasSpeaking && !v.speaking) {
      this.tailUntil = now + WAKE_SPEECH_TAIL_MS;
      this.tailTimer?.cancel();
      this.tailTimer = (d.setTimer ?? defaultTimer)(() => {
        this.tailTimer = null;
        d.onChange();
      }, WAKE_SPEECH_TAIL_MS);
    }
    this.wasSpeaking = v.speaking;
    // A problem belongs to one attempt: turning it off, or another sensitivity, tries again.
    if (!settings.enabled || (this.problemFor && this.problemFor.sensitivity !== settings.sensitivity)) {
      this.problem = null;
      this.problemFor = null;
    }
    const win = d.listenerWindow();
    const decision = decideWake({
      settings,
      voiceMode: d.voiceMode(),
      mic: d.mic(),
      detectorProblem: this.problem,
      listenerWindow: win !== null,
      hidden: d.hidden(),
      locked: this.locked,
      asleep: this.asleep,
      capturing: v.capturing,
      speaking: v.speaking,
      speechTail: now < this.tailUntil,
      fakeMic: d.fakeMic,
    });
    this.decision = decision;

    // The detector runs while it's on and available (listening or paused), and stops otherwise.
    const wantDetector = decision.state === 'listening' || decision.state === 'paused';
    if (wantDetector && this.detectorFor !== settings.sensitivity) {
      this.detectorFor = settings.sensitivity;
      d.detector.start(settings.sensitivity);
      if (this.micWindow !== null) d.detector.connect(this.micWindow); // the restarted spotter needs the stream again
    } else if (!wantDetector && this.detectorFor !== null) {
      this.detectorFor = null;
      d.detector.stop();
    }

    // The microphone stream lives in the companion window only while the decision says so.
    const micTarget = decision.micOpen ? win : null;
    if (micTarget !== this.micWindow) {
      if (this.micWindow !== null) d.send(this.micWindow, { action: 'mic', open: false, feed: false, fake: false });
      d.allowMic(micTarget);
      this.micWindow = micTarget;
      this.feeding = null;
      if (micTarget !== null) d.detector.connect(micTarget);
    }
    if (micTarget !== null && this.feeding !== decision.feed) {
      if (decision.feed) d.detector.reset(); // nothing heard before a pause (e.g. Somi's own voice) carries over
      d.send(micTarget, { action: 'mic', open: true, feed: decision.feed, fake: d.fakeMic === true });
      this.feeding = decision.feed;
    }
    if (micTarget === null) {
      this.feeding = null;
      this.cpu = null;
    }
    return this.status();
  }

  status(): WakeShellStatus {
    return { state: this.decision.state, reason: this.decision.reason, micOpen: this.micWindow !== null, cpu: this.micWindow !== null ? this.cpu : null };
  }

  /** The detector heard "Hey Somi". */
  onDetected(): void {
    const win = this.micWindow;
    if (this.decision.state !== 'listening' || !this.feeding || win === null) {
      this.ignored++;
      return;
    }
    const now = this.deps.now();
    if (now - this.lastDetection < WAKE_DEBOUNCE_MS) {
      this.ignored++;
      return;
    }
    this.lastDetection = now;
    this.deps.send(win, { action: 'chime' });
    void this.deps.wake(win).finally(() => this.deps.onChange());
  }

  /** The detector failed to start or died: unavailable until turned off and on (or another sensitivity). */
  onProblem(message: string): void {
    this.problem = message;
    this.problemFor = { sensitivity: this.deps.settings().sensitivity };
    queueMicrotask(() => this.deps.onChange()); // may be called from inside update()
  }

  /** The companion window reloaded: its stream and port are gone, so open them again. */
  windowReloaded(): void {
    this.micWindow = null;
    this.feeding = null;
    this.deps.onChange();
  }

  /** macOS lock/unlock and sleep/wake (powerMonitor). */
  setSystem(event: 'lock-screen' | 'unlock-screen' | 'suspend' | 'resume'): void {
    if (event === 'lock-screen') this.locked = true;
    else if (event === 'unlock-screen') this.locked = false;
    else if (event === 'suspend') this.asleep = true;
    else this.asleep = false;
    this.deps.onChange();
  }

  setCpu(cpu: WakeShellStatus['cpu']): void {
    this.cpu = cpu;
  }

  get detectorPid(): number | null {
    return this.detectorFor !== null ? this.deps.detector.pid : null;
  }

  get listeningWindow(): number | null {
    return this.micWindow;
  }

  dispose(): void {
    this.tailTimer?.cancel();
    if (this.micWindow !== null) this.deps.send(this.micWindow, { action: 'mic', open: false, feed: false, fake: false });
    this.deps.allowMic(null);
    this.micWindow = null;
    if (this.detectorFor !== null) this.deps.detector.stop();
    this.detectorFor = null;
  }
}
