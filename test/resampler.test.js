const test = require("node:test");
const assert = require("node:assert/strict");
const { Resampler, RingBuffer } = require("../extension/shared/resampler.js");

function sine(freq, rate, n, phase0 = 0) {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = Math.sin(phase0 + (2 * Math.PI * freq * i) / rate);
  return a;
}

function rms(a) {
  let s = 0;
  for (const x of a) s += x * x;
  return Math.sqrt(s / a.length);
}

test("48 kHz -> 16 kHz produces one third of the samples across blocks", () => {
  const r = new Resampler(48000);
  let total = 0;
  for (let b = 0; b < 100; b++) total += r.process([new Float32Array(128)]).length;
  assert.ok(Math.abs(total - (100 * 128) / 3) <= 1, `got ${total}`);
});

test("44.1 kHz -> 16 kHz count is right", () => {
  const r = new Resampler(44100);
  let total = 0;
  for (let b = 0; b < 1000; b++) total += r.process([new Float32Array(128)]).length;
  const expected = (1000 * 128 * 16000) / 44100;
  assert.ok(Math.abs(total - expected) <= 1, `got ${total} want ${expected}`);
});

test("passes 1 kHz, attenuates 15 kHz, downmixes stereo", () => {
  const n = 48000;
  const lo = new Resampler(48000).process([sine(1000, 48000, n), sine(1000, 48000, n)]);
  const hi = new Resampler(48000).process([sine(15000, 48000, n), sine(15000, 48000, n)]);
  const loRms = rms(lo.subarray(1000));
  const hiRms = rms(hi.subarray(1000));
  assert.ok(loRms > 0.6, `1 kHz rms ${loRms}`);
  assert.ok(hiRms < 0.05, `15 kHz rms ${hiRms}`);
});

test("ring buffer returns oldest-first", () => {
  const rb = new RingBuffer(4);
  rb.push(Float32Array.from([1, 2, 3]));
  assert.equal(rb.isFull(), false);
  rb.push(Float32Array.from([4, 5, 6]));
  assert.equal(rb.isFull(), true);
  assert.deepEqual(Array.from(rb.read()), [3, 4, 5, 6]);
});
