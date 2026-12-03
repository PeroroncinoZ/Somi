/**
 * Voice-activity end detection for push-to-talk and the wake word (M8, D-067).
 * Fed with microphone RMS levels (WebAudio, in the renderer), it decides when
 * a recording should end even if the key release never reaches Somi:
 * - the first CALIBRATE_MS set the room's noise floor;
 * - speech starts once the level stays above the threshold for SPEECH_MS;
 * - after speech, SILENCE_MS below the threshold ends it ("silence");
 * - with no speech at all, NO_SPEECH_MS ends it ("no_speech").
 * A wake-word recording (D-068) starts while the user may already be talking,
 * so it passes the floor measured before the wake word instead of calibrating.
 * Pure: no timers or audio here, so tests drive it with fake levels and times.
 */

export const CALIBRATE_MS = 300;
export const SPEECH_MS = 150;
export const SILENCE_MS = 1_500;
export const NO_SPEECH_MS = 8_000;
/** Floor for the threshold so a silent room's tiny noise floor doesn't make every breath "speech". */
export const MIN_THRESHOLD = 0.012;

export type VadVerdict = 'continue' | 'silence' | 'no_speech';

/** Speech must clearly beat the room: 3× the floor, at least floor + 0.01, never below MIN_THRESHOLD. */
export function thresholdFor(floor: number): number {
  return Math.max(floor * 3, floor + 0.01, MIN_THRESHOLD);
}

export class SilenceDetector {
  private start: number | null = null;
  private floorSum = 0;
  private floorCount = 0;
  private threshold: number | null = null;
  private aboveSince: number | null = null;
  private lastLoud: number | null = null;
  speechStarted = false;

  /** `floor`: a noise floor already measured (skips calibration). */
  constructor(floor: number | null = null) {
    if (floor !== null && Number.isFinite(floor) && floor >= 0) this.threshold = thresholdFor(floor);
  }

  /** One level sample (RMS of the latest audio frame, 0..1) at time `t` ms. */
  push(t: number, rms: number): VadVerdict {
    this.start ??= t;
    const elapsed = t - this.start;
    if (this.threshold === null) {
      if (elapsed < CALIBRATE_MS) {
        this.floorSum += rms;
        this.floorCount++;
        return 'continue';
      }
      const floor = this.floorCount > 0 ? this.floorSum / this.floorCount : 0;
      this.threshold = thresholdFor(floor);
    }
    const loud = rms >= this.threshold;
    if (!this.speechStarted) {
      if (loud) {
        this.aboveSince ??= t;
        if (t - this.aboveSince >= SPEECH_MS) {
          this.speechStarted = true;
          this.lastLoud = t;
        }
      } else this.aboveSince = null;
      return !this.speechStarted && elapsed >= NO_SPEECH_MS ? 'no_speech' : 'continue';
    }
    if (loud) this.lastLoud = t;
    return t - (this.lastLoud ?? t) >= SILENCE_MS ? 'silence' : 'continue';
  }

  /** The calibrated threshold (null while calibrating). */
  get level(): number | null {
    return this.threshold;
  }
}

/** RMS of a frame of float samples (-1..1). */
export function rms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]!;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}
