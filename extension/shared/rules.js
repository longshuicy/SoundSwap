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
   * @returns {{ state: object, events: string[] }} events:
   *   "start"  sound began: duck and speak the phrase
   *   "resume" sound came back during cooldown: duck again, but don't repeat the phrase
   *   "end"    sound gone: restore volume
   * Cooldown is the minimum gap between phrases, counted from the last "start"; it never
   * stops the sound being ducked.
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
      case STATES.COOLDOWN:
        if (score >= threshold) {
          s.state = STATES.ACTIVE;
          if (now >= s.cooldownUntil) {
            events.push("start");
            s.cooldownUntil = now + adv.cooldownSec * 1000;
          } else {
            events.push("resume");
          }
        } else if (now >= s.cooldownUntil) {
          s.state = STATES.IDLE;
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
          s.state = now < s.cooldownUntil ? STATES.COOLDOWN : STATES.IDLE;
          events.push("end");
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

  // A rule's score at or above this fraction of its threshold counts as "the sound has begun".
  const RISE_RATIO = 0.25;

  /**
   * Track where a rule's sound began. Times are audio-clock seconds of each window's newest
   * sample. Returns the end time of the last window before the score rose (the sound entered
   * after it), or null while the score is low.
   */
  function trackRise(prevRiseFrom, raw, threshold, prevWindowEnd) {
    if (raw < RISE_RATIO * threshold) return null;
    if (prevRiseFrom != null) return prevRiseFrom;
    return prevWindowEnd == null ? -Infinity : prevWindowEnd;
  }

  /**
   * Audio-clock time at which a just-detected sound started.
   * The sound is in the current window, so it started no earlier than windowEnd − windowSec;
   * it entered after the last low-score window, less slackSec in case that window already held
   * a faint start of it.
   */
  function estimateOnset({ riseFrom, windowEnd, windowSec, slackSec = 0.15 }) {
    const earliest = windowEnd - windowSec;
    if (riseFrom == null || !Number.isFinite(riseFrom)) return earliest;
    return Math.min(windowEnd, Math.max(earliest, riseFrom - slackSec));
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
    RISE_RATIO,
    trackRise,
    estimateOnset,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SoundSwap = Object.assign(root.SoundSwap || {}, { rules: api });
})(typeof globalThis !== "undefined" ? globalThis : this);
