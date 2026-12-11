const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../extension/shared/settings.js");

test("defaults are already normalized", () => {
  const d = S.defaultSettings();
  assert.deepEqual(S.normalizeSettings(d), d);
});

test("garbage input yields defaults", () => {
  assert.deepEqual(S.normalizeSettings(null).rules.length, 1);
  assert.equal(S.normalizeSettings("nope").version, S.SETTINGS_VERSION);
});

test("values are clamped and bad actions fixed", () => {
  const s = S.normalizeSettings({
    rules: [{ id: "x", action: "explode", volume: 500, advanced: { threshold: 9, fadeMs: -5 } }],
  });
  const r = s.rules[0];
  assert.equal(r.action, "say");
  assert.equal(r.volume, 100);
  assert.equal(r.advanced.threshold, 0.95);
  assert.equal(r.advanced.fadeMs, 0);
  assert.equal(r.advanced.cooldownSec, 3);
});

test("duplicate rule ids are made unique", () => {
  const s = S.normalizeSettings({ rules: [{ id: "a" }, { id: "a" }] });
  assert.notEqual(s.rules[0].id, s.rules[1].id);
});

test("presets produce valid rules", () => {
  for (const make of Object.values(S.PRESETS)) {
    const r = make();
    assert.deepEqual(S.normalizeRule(r), r);
  }
});

test("lookaheadMs defaults, clamps and rounds", () => {
  assert.equal(S.defaultSettings().lookaheadMs, S.LOOKAHEAD_DEFAULT_MS);
  assert.equal(S.normalizeSettings({ rules: [] }).lookaheadMs, S.LOOKAHEAD_DEFAULT_MS);
  assert.equal(S.normalizeSettings({ lookaheadMs: 99999 }).lookaheadMs, 2000);
  assert.equal(S.normalizeSettings({ lookaheadMs: -5 }).lookaheadMs, 0);
  assert.equal(S.normalizeSettings({ lookaheadMs: "abc" }).lookaheadMs, S.LOOKAHEAD_DEFAULT_MS);
  assert.equal(S.normalizeSettings({ lookaheadMs: 750.4 }).lookaheadMs, 750);
});
