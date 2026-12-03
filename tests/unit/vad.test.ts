import { describe, expect, it } from 'vitest';
import { NO_SPEECH_MS, SILENCE_MS, SilenceDetector, rms, type VadVerdict } from '../../src/shared/vad';

/** Feeds levels every 50 ms from `from` to `to` (ms); returns the first non-continue verdict and when. */
function feed(d: SilenceDetector, from: number, to: number, level: number | ((t: number) => number)): { verdict: VadVerdict; at: number } {
  for (let t = from; t <= to; t += 50) {
    const v = d.push(t, typeof level === 'number' ? level : level(t));
    if (v !== 'continue') return { verdict: v, at: t };
  }
  return { verdict: 'continue', at: to };
}

const ROOM = 0.004; // a quiet room
const VOICE = 0.08;

describe('end of speech (D-067)', () => {
  it('release missed: 1.5 s of silence after speech ends the recording', () => {
    const d = new SilenceDetector();
    expect(feed(d, 0, 250, ROOM).verdict).toBe('continue'); // calibration
    expect(feed(d, 300, 2_300, VOICE).verdict).toBe('continue'); // talking
    expect(d.speechStarted).toBe(true);
    const end = feed(d, 2_350, 6_000, ROOM);
    expect(end.verdict).toBe('silence');
    expect(end.at - 2_300).toBeGreaterThanOrEqual(SILENCE_MS);
    expect(end.at - 2_300).toBeLessThan(SILENCE_MS + 100);
  });

  it('short pauses between words do not end it', () => {
    const d = new SilenceDetector();
    feed(d, 0, 250, ROOM);
    // 1 s of talking, 0.8 s pause, repeated
    const res = feed(d, 300, 6_000, (t) => ((t - 300) % 1_800 < 1_000 ? VOICE : ROOM));
    expect(res.verdict).toBe('continue');
  });

  it('silence before any speech does not stop it within 5 s; the no-speech timeout ends it at 8 s', () => {
    const d = new SilenceDetector();
    expect(feed(d, 0, 5_000, ROOM).verdict).toBe('continue');
    const end = feed(d, 5_050, 10_000, ROOM);
    expect(end).toEqual({ verdict: 'no_speech', at: NO_SPEECH_MS });
  });

  it('a click or breath shorter than 150 ms is not speech', () => {
    const d = new SilenceDetector();
    feed(d, 0, 250, ROOM);
    feed(d, 300, 350, VOICE); // 100 ms blip
    expect(feed(d, 400, 4_000, ROOM).verdict).toBe('continue');
    expect(d.speechStarted).toBe(false);
  });

  it('the threshold follows the room: a noisy floor needs louder speech', () => {
    const quiet = new SilenceDetector();
    feed(quiet, 0, 300, 0.001);
    const noisy = new SilenceDetector();
    feed(noisy, 0, 300, 0.03);
    expect(quiet.level).toBeCloseTo(0.012); // the minimum
    expect(noisy.level).toBeCloseTo(0.09);
    // Background hum at the noisy floor never counts as speech.
    expect(feed(noisy, 350, 5_000, 0.035).verdict).toBe('continue');
    expect(noisy.speechStarted).toBe(false);
  });

  it('rms', () => {
    expect(rms([])).toBe(0);
    expect(rms([0.5, -0.5, 0.5, -0.5])).toBeCloseTo(0.5);
  });
});
