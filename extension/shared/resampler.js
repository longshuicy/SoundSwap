/*
 * Downmix + resample to 16 kHz mono for YAMNet.
 * Used inside the AudioWorklet (imported as a module) and by the
 * ScriptProcessor fallback in the content script; also unit-tested in Node.
 */
(function (root) {
  "use strict";

  const TARGET_RATE = 16000;

  /** RBJ biquad low-pass, direct form I. */
  class LowPass {
    constructor(sampleRate, cutoff, q = Math.SQRT1_2) {
      const w0 = (2 * Math.PI * cutoff) / sampleRate;
      const alpha = Math.sin(w0) / (2 * q);
      const cos = Math.cos(w0);
      const a0 = 1 + alpha;
      this.b0 = (1 - cos) / 2 / a0;
      this.b1 = (1 - cos) / a0;
      this.b2 = this.b0;
      this.a1 = (-2 * cos) / a0;
      this.a2 = (1 - alpha) / a0;
      this.x1 = this.x2 = this.y1 = this.y2 = 0;
    }
    process(x) {
      const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
      this.x2 = this.x1;
      this.x1 = x;
      this.y2 = this.y1;
      this.y1 = y;
      return y;
    }
  }

  class Resampler {
    constructor(inputRate, outputRate = TARGET_RATE) {
      this.step = inputRate / outputRate;
      // Two cascaded biquads (~-24 dB/oct) a bit under the output Nyquist.
      const cutoff = Math.min(outputRate * 0.45, inputRate * 0.45);
      this.lp1 = new LowPass(inputRate, cutoff);
      this.lp2 = new LowPass(inputRate, cutoff);
      this.pos = 0; // fractional read position relative to the current block start
      this.prev = 0; // last filtered sample of the previous block
    }

    /**
     * @param {Float32Array[]} channels one array per input channel, equal length
     * @returns {Float32Array} 16 kHz mono samples
     */
    process(channels) {
      const n = channels.length ? channels[0].length : 0;
      if (n === 0) return new Float32Array(0);
      const filtered = new Float32Array(n);
      const nc = channels.length;
      for (let i = 0; i < n; i++) {
        let m = 0;
        for (let c = 0; c < nc; c++) m += channels[c][i];
        filtered[i] = this.lp2.process(this.lp1.process(m / nc));
      }
      const out = [];
      // Position -1 refers to this.prev; positions 0..n-1 to filtered[].
      while (this.pos < n - 1) {
        const i = Math.floor(this.pos);
        const frac = this.pos - i;
        const a = i < 0 ? this.prev : filtered[i];
        const b = filtered[i + 1];
        out.push(a + (b - a) * frac);
        this.pos += this.step;
      }
      this.pos -= n;
      this.prev = filtered[n - 1];
      return Float32Array.from(out);
    }
  }

  /** Fixed-size ring buffer that can return its contents oldest-first. */
  class RingBuffer {
    constructor(size) {
      this.buf = new Float32Array(size);
      this.size = size;
      this.write = 0;
      this.filled = 0;
    }
    push(samples) {
      for (let i = 0; i < samples.length; i++) {
        this.buf[this.write] = samples[i];
        this.write = (this.write + 1) % this.size;
      }
      this.filled = Math.min(this.size, this.filled + samples.length);
    }
    isFull() {
      return this.filled === this.size;
    }
    read() {
      const out = new Float32Array(this.size);
      out.set(this.buf.subarray(this.write));
      out.set(this.buf.subarray(0, this.write), this.size - this.write);
      return out;
    }
    clear() {
      this.buf.fill(0);
      this.write = 0;
      this.filled = 0;
    }
  }

  const api = { TARGET_RATE, LowPass, Resampler, RingBuffer };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SoundSwap = Object.assign(root.SoundSwap || {}, { resampler: api });
})(typeof globalThis !== "undefined" ? globalThis : this);
