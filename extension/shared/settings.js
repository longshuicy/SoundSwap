/*
 * Settings schema, defaults, presets and migration.
 * The whole object lives in chrome.storage.sync under the key "settings".
 */
(function (root) {
  "use strict";

  const SETTINGS_VERSION = 1;
  const STORAGE_KEY = "settings";
  const ACTIONS = Object.freeze(["say", "mute", "lower"]);

  const ADVANCED_DEFAULTS = Object.freeze({
    threshold: 0.3,
    cooldownSec: 3,
    releaseSec: 0.5,
    fadeMs: 80,
  });

  const LIMITS = Object.freeze({
    threshold: [0.05, 0.95],
    cooldownSec: [0, 30],
    releaseSec: [0.1, 2],
    fadeMs: [0, 300],
    volume: [0, 100],
    rate: [0.1, 3],
    pitch: [0, 2],
    lookaheadMs: [0, 2000],
  });
  // Delay the video's audio by this much so a sound is recognised before you hear it.
  const LOOKAHEAD_DEFAULT_MS = 1000;

  function newId() {
    return "r_" + Math.random().toString(36).slice(2, 10);
  }

  function makeRule(overrides = {}) {
    return {
      id: overrides.id || newId(),
      enabled: true,
      classes: [],
      action: "say",
      say: { text: "{sound}!", voice: null, rate: 1.0, pitch: 1.0 },
      volume: 0,
      advanced: { ...ADVANCED_DEFAULTS },
      ...overrides,
    };
  }

  const PRESETS = Object.freeze({
    doorbell: () =>
      makeRule({
        id: "r_doorbell",
        classes: ["Doorbell", "Ding-dong"],
        say: { text: "ding dong, nobody's home!", voice: null, rate: 1.0, pitch: 1.2 },
      }),
    meow: () =>
      makeRule({
        id: "r_meow",
        classes: ["Meow", "Cat"],
        say: { text: "a cat says hello", voice: null, rate: 1.0, pitch: 1.0 },
      }),
    bark: () =>
      makeRule({
        id: "r_bark",
        classes: ["Bark", "Dog"],
        say: { text: "woof woof, good dog", voice: null, rate: 1.0, pitch: 1.0 },
      }),
  });

  function defaultSettings() {
    return {
      version: SETTINGS_VERSION,
      enabled: true,
      sites: ["youtube.com"],
      showToast: true,
      debug: false,
      lookaheadMs: LOOKAHEAD_DEFAULT_MS,
      rules: [PRESETS.doorbell()],
    };
  }

  function clamp(v, [lo, hi], fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(hi, Math.max(lo, n));
  }

  function normalizeRule(r) {
    const base = makeRule({ id: r && r.id });
    if (!r || typeof r !== "object") return base;
    const say = { ...base.say, ...(r.say || {}) };
    const adv = { ...ADVANCED_DEFAULTS, ...(r.advanced || {}) };
    return {
      id: typeof r.id === "string" && r.id ? r.id : base.id,
      enabled: r.enabled !== false,
      classes: Array.isArray(r.classes) ? r.classes.filter((c) => typeof c === "string") : [],
      action: ACTIONS.includes(r.action) ? r.action : "say",
      say: {
        text: typeof say.text === "string" ? say.text : base.say.text,
        voice: typeof say.voice === "string" && say.voice ? say.voice : null,
        rate: clamp(say.rate, LIMITS.rate, 1),
        pitch: clamp(say.pitch, LIMITS.pitch, 1),
      },
      volume: clamp(r.volume, LIMITS.volume, 0),
      advanced: {
        threshold: clamp(adv.threshold, LIMITS.threshold, ADVANCED_DEFAULTS.threshold),
        cooldownSec: clamp(adv.cooldownSec, LIMITS.cooldownSec, ADVANCED_DEFAULTS.cooldownSec),
        releaseSec: clamp(adv.releaseSec, LIMITS.releaseSec, ADVANCED_DEFAULTS.releaseSec),
        fadeMs: clamp(adv.fadeMs, LIMITS.fadeMs, ADVANCED_DEFAULTS.fadeMs),
      },
    };
  }

  /** Migrate and sanitize anything read from storage or imported from a file. */
  function normalizeSettings(raw) {
    const d = defaultSettings();
    if (!raw || typeof raw !== "object") return d;
    // Future: switch on raw.version to convert older shapes.
    const ids = new Set();
    const rules = Array.isArray(raw.rules) ? raw.rules.map(normalizeRule) : d.rules;
    for (const r of rules) {
      while (ids.has(r.id)) r.id = newId();
      ids.add(r.id);
    }
    return {
      version: SETTINGS_VERSION,
      enabled: raw.enabled !== false,
      sites: Array.isArray(raw.sites) ? raw.sites.filter((s) => typeof s === "string") : d.sites,
      showToast: raw.showToast !== false,
      debug: raw.debug === true,
      lookaheadMs: Math.round(clamp(raw.lookaheadMs, LIMITS.lookaheadMs, LOOKAHEAD_DEFAULT_MS)),
      rules,
    };
  }

  const api = {
    SETTINGS_VERSION,
    STORAGE_KEY,
    ACTIONS,
    ADVANCED_DEFAULTS,
    LIMITS,
    LOOKAHEAD_DEFAULT_MS,
    PRESETS,
    makeRule,
    defaultSettings,
    normalizeRule,
    normalizeSettings,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SoundSwap = Object.assign(root.SoundSwap || {}, { settings: api });
})(typeof globalThis !== "undefined" ? globalThis : this);
