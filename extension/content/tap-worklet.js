// AudioWorklet: downmix the video's audio to mono 16 kHz and post ~100 ms blocks, each with
// `end`, the audio-clock time just after its last sample (exact, unlike main-thread timers).
// Loaded with audioWorklet.addModule(), so this file is an ES module.
import "../shared/resampler.js";

const { Resampler } = globalThis.SoundSwap.resampler;
const BLOCK = 1600; // 100 ms at 16 kHz

class SoundSwapTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.resampler = new Resampler(sampleRate);
    this.pending = new Float32Array(BLOCK);
    this.fill = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (input && input.length) {
      const end = currentTime + input[0].length / sampleRate;
      const out = this.resampler.process(input);
      let i = 0;
      while (i < out.length) {
        const n = Math.min(BLOCK - this.fill, out.length - i);
        this.pending.set(out.subarray(i, i + n), this.fill);
        this.fill += n;
        i += n;
        if (this.fill === BLOCK) {
          // Samples after this block in `out` are newer; their share is subtracted from `end`.
          const blockEnd = end - (out.length - i) / 16000;
          this.port.postMessage({ samples: this.pending, end: blockEnd }, [this.pending.buffer]);
          this.pending = new Float32Array(BLOCK);
          this.fill = 0;
        }
      }
    }
    return true; // keep alive
  }
}

registerProcessor("soundswap-tap", SoundSwapTap);
