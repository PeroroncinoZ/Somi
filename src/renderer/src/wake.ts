/**
 * "Hey Somi" in the companion window (D-068). Main says when to hold the
 * microphone open and when to feed the detector. Frames (16 kHz, 100 ms) go
 * through the preload's MessagePort straight to the local detector process,
 * or are dropped. Nothing is kept except the last few seconds of frame
 * *levels* (numbers, not audio), used as the noise floor for the recording
 * that follows the wake word.
 */
import { useEffect } from 'react';
import { noiseFloor, WAKE_SAMPLE_RATE, WakeControlEvent } from '../../shared/wake';
import { rms } from '../../shared/vad';
import workletUrl from './wake-worklet.js?url&no-inline';

/** 3 s of frame levels. */
const LEVELS = 30;

interface Listener {
  stream: MediaStream;
  ctx: AudioContext;
  node: AudioWorkletNode;
}

let listener: Listener | null = null;
let opening: Promise<void> | null = null;
let wantOpen = false;
let feeding = false;
const levels: number[] = [];

/** The open wake-word stream, cloned for the recording after the wake word (no second microphone start). */
export function cloneWakeStream(): MediaStream | null {
  return listener?.stream.active ? listener.stream.clone() : null;
}

/** The room's level before the wake word, for end-of-speech detection; null if unknown. */
export function wakeNoiseFloor(): number | null {
  return noiseFloor(levels);
}

async function open(): Promise<void> {
  if (listener || opening) return opening ?? undefined;
  opening = (async () => {
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      ctx = new AudioContext({ sampleRate: WAKE_SAMPLE_RATE });
      await ctx.audioWorklet.addModule(workletUrl);
      const node = new AudioWorkletNode(ctx, 'somi-wake-frames', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
      const mute = ctx.createGain();
      mute.gain.value = 0;
      ctx.createMediaStreamSource(stream).connect(node);
      node.connect(mute).connect(ctx.destination); // keeps the graph pulling; outputs silence
      node.port.onmessage = (e: MessageEvent<unknown>) => {
        const frame = e.data;
        if (!(frame instanceof Float32Array)) return;
        levels.push(rms(frame));
        if (levels.length > LEVELS) levels.shift();
        if (feeding) window.somi.wakeFeed(frame); // transferred: this page keeps nothing
      };
      if (!wantOpen) throw new Error('closed while opening');
      listener = { stream, ctx, node };
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close();
    } finally {
      opening = null;
    }
  })();
  return opening;
}

function close(): void {
  const l = listener;
  listener = null;
  feeding = false;
  levels.length = 0;
  if (!l) return;
  l.node.port.onmessage = null;
  l.stream.getTracks().forEach((t) => t.stop());
  void l.ctx.close();
}

/** A short two-note chime: "I'm listening". Under 150 ms so the recording's speech detector ignores it. */
function chime(): void {
  try {
    const ctx = new AudioContext();
    const t = ctx.currentTime;
    for (const [freq, at] of [
      [880, 0],
      [1320, 0.06],
    ] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + at);
      gain.gain.exponentialRampToValueAtTime(0.08, t + at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.06);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t + at);
      osc.stop(t + at + 0.07);
    }
    setTimeout(() => void ctx.close(), 400);
  } catch {
    /* no audio output: the companion still shows it's listening */
  }
}

/** Mount once, in the companion window. */
export function useWakeListener(): void {
  useEffect(() => {
    const off = window.somi.onWakeControl((raw) => {
      const e = WakeControlEvent.safeParse(raw);
      if (!e.success) return;
      if (e.data.action === 'chime') return chime();
      wantOpen = e.data.open;
      feeding = e.data.open && e.data.feed;
      if (e.data.open) void open();
      else close();
    });
    return () => {
      off();
      wantOpen = false;
      close();
    };
  }, []);
}
