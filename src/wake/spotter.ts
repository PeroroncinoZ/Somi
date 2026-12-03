/**
 * Wraps sherpa-onnx's keyword spotter for "Hey Somi" (D-068). Pure glue: the
 * caller supplies the sherpa module, so tests can load the real addon and the
 * worker can load it inside its utility process. No network, no files written.
 */
import { join } from 'node:path';
import { keywordsLine, WAKE_KEYWORD_ID, WAKE_MAX_FRAME_SAMPLES, WAKE_SAMPLE_RATE, type WakeSensitivity } from '../shared/wake';

/** The part of sherpa-onnx-node's API Somi uses. */
export interface SherpaModule {
  KeywordSpotter: new (config: Record<string, unknown>) => SherpaSpotter;
}
interface SherpaStream {
  acceptWaveform(obj: { sampleRate: number; samples: Float32Array }): void;
}
interface SherpaSpotter {
  createStream(): SherpaStream;
  isReady(s: SherpaStream): boolean;
  decode(s: SherpaStream): void;
  reset(s: SherpaStream): void;
  getResult(s: SherpaStream): { keyword?: string };
}

export const MODEL_FILES = { encoder: 'encoder.int8.onnx', decoder: 'decoder.int8.onnx', joiner: 'joiner.int8.onnx', tokens: 'tokens.txt' } as const;

export class WakeSpotter {
  private readonly spotter: SherpaSpotter;
  private stream: SherpaStream;

  constructor(sherpa: SherpaModule, modelDir: string, sensitivity: WakeSensitivity) {
    const kw = keywordsLine(sensitivity);
    this.spotter = new sherpa.KeywordSpotter({
      featConfig: { sampleRate: WAKE_SAMPLE_RATE, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: join(modelDir, MODEL_FILES.encoder), decoder: join(modelDir, MODEL_FILES.decoder), joiner: join(modelDir, MODEL_FILES.joiner) },
        tokens: join(modelDir, MODEL_FILES.tokens),
        numThreads: 1,
        provider: 'cpu',
        debug: 0,
      },
      keywordsBuf: kw,
      keywordsBufSize: Buffer.byteLength(kw),
    });
    this.stream = this.spotter.createStream();
  }

  /** Feeds one frame; true when "Hey Somi" was just heard. Bad frames are ignored. */
  accept(samples: unknown): boolean {
    if (!(samples instanceof Float32Array) || samples.length === 0 || samples.length > WAKE_MAX_FRAME_SAMPLES) return false;
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i]!;
      if (!Number.isFinite(v)) samples[i] = 0;
      else if (v > 1) samples[i] = 1;
      else if (v < -1) samples[i] = -1;
    }
    this.stream.acceptWaveform({ sampleRate: WAKE_SAMPLE_RATE, samples });
    let hit = false;
    while (this.spotter.isReady(this.stream)) {
      this.spotter.decode(this.stream);
      if (this.spotter.getResult(this.stream).keyword === WAKE_KEYWORD_ID) {
        hit = true;
        this.spotter.reset(this.stream);
      }
    }
    return hit;
  }

  /** Forgets everything heard so far (after Somi speaks, or after a pause). */
  reset(): void {
    this.stream = this.spotter.createStream();
  }
}
