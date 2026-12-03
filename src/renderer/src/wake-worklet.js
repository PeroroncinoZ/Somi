/* global AudioWorkletProcessor, registerProcessor */
/**
 * "Hey Somi" (D-068): runs on the audio thread of the companion's 16 kHz
 * AudioContext and hands the page 100 ms frames (1600 samples). The page sends
 * them to the local detector or drops them; nothing here stores audio.
 */
const FRAME = 1600;

class SomiWakeFrames extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(FRAME);
    this.n = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === FRAME) {
          this.port.postMessage(this.buf, [this.buf.buffer]);
          this.buf = new Float32Array(FRAME);
          this.n = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('somi-wake-frames', SomiWakeFrames);
