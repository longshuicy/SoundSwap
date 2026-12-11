const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../extension/shared/rules.js");

const ADV = { threshold: 0.3, cooldownSec: 3, releaseSec: 0.5, fadeMs: 80 };

function run(scores, { stepMs = 250, adv = ADV } = {}) {
  let st = R.createRuleState();
  const log = [];
  scores.forEach((s, i) => {
    const r = R.stepRule(st, s, adv, i * stepMs);
    st = r.state;
    log.push({ t: i * stepMs, state: st.state, events: r.events });
  });
  return log;
}

test("ruleScore takes the max over selected classes", () => {
  const scores = new Float32Array(521);
  scores[10] = 0.2;
  scores[20] = 0.6;
  assert.ok(Math.abs(R.ruleScore(scores, [10, 20]) - 0.6) < 1e-6);
  assert.equal(R.ruleScore(scores, []), 0);
});

test("single-window spike is smoothed away", () => {
  const log = run([0, 0.5, 0, 0]);
  assert.ok(log.every((l) => l.state === "idle"));
});

test("sustained sound starts, releases, cools down, returns to idle", () => {
  // 4 high windows, then silence for long enough to release and cool down.
  const scores = [0.5, 0.5, 0.5, 0.5, ...Array(20).fill(0)];
  const log = run(scores);
  const starts = log.filter((l) => l.events.includes("start"));
  const ends = log.filter((l) => l.events.includes("end"));
  assert.equal(starts.length, 1);
  assert.equal(starts[0].t, 0); // avg of [0.5] >= 0.3
  assert.equal(ends.length, 1);
  assert.equal(log.at(-1).state, "idle");
});

test("flicker between 0.7x and 1x threshold keeps the rule active", () => {
  const log = run([0.5, 0.5, 0.25, 0.25, 0.25, 0.25]);
  assert.ok(log.slice(0).every((l) => l.state === "active"));
});

test("score returning during release goes back to active without a new start", () => {
  const log = run([0.5, 0.5, 0, 0, 0.6, 0.6]);
  assert.equal(log[3].state, "releasing");
  assert.equal(log[5].state, "active");
  assert.equal(log.filter((l) => l.events.includes("start")).length, 1);
});

test("cooldown blocks a re-trigger", () => {
  // release 0.5 s, cooldown 3 s; a new sound 1 s after release must not fire.
  const scores = [0.5, 0.5, 0, 0, 0, 0, 0.5, 0.5, 0.5];
  const log = run(scores);
  assert.equal(log.filter((l) => l.events.includes("start")).length, 1);
  assert.ok(log.slice(6).every((l) => l.state === "cooldown"));
});

test("fires again after cooldown if sound is still present", () => {
  const adv = { ...ADV, cooldownSec: 0.5 };
  const scores = [0.5, 0.5, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5];
  const log = run(scores, { adv });
  assert.equal(log.filter((l) => l.events.includes("start")).length, 2);
});

test("targetGain: lowest volume wins, mute is 0, idle rules ignored", () => {
  const rules = [
    { id: "a", action: "lower", volume: 40 },
    { id: "b", action: "say", volume: 10 },
    { id: "c", action: "mute", volume: 80 },
  ];
  const active = { state: "active" };
  const idle = { state: "idle" };
  assert.equal(R.targetGain(rules, { a: active, b: idle, c: idle }), 0.4);
  assert.equal(R.targetGain(rules, { a: active, b: active, c: idle }), 0.1);
  assert.equal(R.targetGain(rules, { a: active, b: active, c: { state: "releasing" } }), 0);
  assert.equal(R.targetGain(rules, {}), 1);
});

test("renderPhrase substitutes {sound}", () => {
  assert.equal(R.renderPhrase("{sound}! {sound}?", "Meow"), "Meow! Meow?");
  assert.equal(R.renderPhrase(undefined, "x"), "");
});

test("trackRise remembers the first window of a rise and resets when low", () => {
  assert.equal(R.trackRise(null, 0.01, 0.3, 100), null);
  assert.equal(R.trackRise(null, 0.1, 0.3, 200), 200); // 0.1 >= 0.25 * 0.3
  assert.equal(R.trackRise(200, 0.5, 0.3, 300), 200);
  assert.equal(R.trackRise(200, 0.02, 0.3, 400), null);
});

test("onsetOffsetSec lands the swap on the estimated onset", () => {
  const base = { now: 10_000, lookaheadSec: 1, windowSec: 0.975, slackSec: 0.2, marginSec: 0.1 };
  // Rose 400 ms ago -> onset ~600 ms ago -> heard in ~400 ms, minus 100 ms margin.
  assert.ok(Math.abs(R.onsetOffsetSec({ ...base, riseAt: 9_600 }) - 0.3) < 1e-9);
  // Detected later than the lookahead: act immediately.
  assert.equal(R.onsetOffsetSec({ ...base, riseAt: 8_000, lookaheadSec: 0.5 }), 0);
  // Unknown or ancient rise: assume the sound began one window (+ slack) ago.
  assert.equal(R.onsetOffsetSec({ ...base, riseAt: null }), 0);
  assert.equal(R.onsetOffsetSec({ ...base, riseAt: 1_000, lookaheadSec: 2 }), R.onsetOffsetSec({ ...base, riseAt: null, lookaheadSec: 2 }));
  // No lookahead: always immediate.
  assert.equal(R.onsetOffsetSec({ ...base, riseAt: 9_900, lookaheadSec: 0 }), 0);
});
