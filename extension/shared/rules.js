/*
 * SoundSwap rule engine: pure functions, no browser APIs.
 * Loaded as a classic script in the extension (exports to globalThis.SoundSwap)
 * and with require() in Node tests.
 */
(function (root) {
  "use strict";

  const STATES = Object.freeze({
    IDLE: "idle",
    ACTIVE: "active",
    RELEASING: "releasing",
    COOLDOWN: "cooldown",
  });

  // Active -> Releasing when the score drops below this fraction of the threshold.
  const RELEASE_RATIO = 0.7;
  // Number of classifier windows averaged before deciding.
  const SMOOTHING_WINDOWS = 2;

  function createRuleState() {
    return {
      state: STATES.IDLE,
      history: [],
      releaseStartedAt: 0,
      cooldownUntil: 0,
      lastScore: 0,
    };
  }

  /** Rule score = highest score among the rule's selected class indices. */
  function ruleScore(scores, classIndices) {
    let best = 0;
    for (const i of classIndices) {
      const s = scores[i];
      if (s > best) best = s;
    }
    return best;
  }

  function smooth(history) {
    if (history.length === 0) return 0;
    let sum = 0;
    for (const s of history) sum += s;
    return sum / history.length;
  }

  /**
   * Advance one rule by one classifier window.
   * @param {object} prev   state from createRuleState() or a previous step
   * @param {number} raw    the rule's raw score for this window (0..1)
   * @param {object} adv    { threshold, cooldownSec, releaseSec }
   * @param {number} now    timestamp in ms
   * @returns {{ state: object, events: string[] }} events: "start" | "end"
   */
  function stepRule(prev, raw, adv, now) {
    const s = {
      ...prev,
      history: [...prev.history, raw].slice(-SMOOTHING_WINDOWS),
    };
    const score = smooth(s.history);
    s.lastScore = score;
    const events = [];
    const threshold = adv.threshold;

    switch (s.state) {
      case STATES.IDLE:
        if (score >= threshold && now >= s.cooldownUntil) {
          s.state = STATES.ACTIVE;
          events.push("start");
        }
        break;
      case STATES.ACTIVE:
        if (score < RELEASE_RATIO * threshold) {
          s.state = STATES.RELEASING;
          s.releaseStartedAt = now;
        }
        break;
      case STATES.RELEASING:
        if (score >= threshold) {
          s.state = STATES.ACTIVE;
        } else if (now - s.releaseStartedAt >= adv.releaseSec * 1000) {
          s.state = STATES.COOLDOWN;
          s.cooldownUntil = now + adv.cooldownSec * 1000;
          events.push("end");
        }
        break;
      case STATES.COOLDOWN:
        if (now >= s.cooldownUntil) {
          s.state = STATES.IDLE;
          // Re-evaluate immediately so a sound that is already loud can fire.
          if (score >= threshold) {
            s.state = STATES.ACTIVE;
            events.push("start");
          }
        }
        break;
      default:
        throw new Error(`Unknown rule state: ${s.state}`);
    }
    return { state: s, events };
  }

  function isDucking(state) {
    return state.state === STATES.ACTIVE || state.state === STATES.RELEASING;
  }

  /** Volume (0..1) a rule wants while it is active. */
  function ruleVolume(rule) {
    if (rule.action === "mute") return 0;
    const v = Number(rule.volume);
    if (!Number.isFinite(v)) return 0;
    return Math.min(1, Math.max(0, v / 100));
  }

  /** Lowest volume among ducking rules wins; 1 when none are ducking. */
  function targetGain(rules, statesById) {
    let gain = 1;
    for (const rule of rules) {
      const st = statesById[rule.id];
      if (st && isDucking(st)) gain = Math.min(gain, ruleVolume(rule));
    }
    return gain;
  }

  /** Replace {sound} in the phrase with the triggering class name. */
  function renderPhrase(template, soundName) {
    return String(template ?? "").replace(/\{sound\}/g, soundName);
  }

  const api = {
    STATES,
    RELEASE_RATIO,
    SMOOTHING_WINDOWS,
    createRuleState,
    ruleScore,
    stepRule,
    isDucking,
    ruleVolume,
    targetGain,
    renderPhrase,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SoundSwap = Object.assign(root.SoundSwap || {}, { rules: api });
})(typeof globalThis !== "undefined" ? globalThis : this);
