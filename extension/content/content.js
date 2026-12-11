/*
 * SoundSwap content script.
 * Finds the page's <video>, routes its audio through a Web Audio graph
 *   video → MediaElementSource ─┬→ Delay (lookahead) → Gain (duck) → Gain (seek mute) → speakers
 *                                └→ tap (AudioWorklet or ScriptProcessor) → classifier
 * classifies the latest ~1 s every 100 ms, runs the rule state machine,
 * ducks the gain and speaks the rule's phrase.
 *
 * Lookahead: the classifier hears the audio as soon as it is decoded, but the speakers get it
 * `lookaheadMs` later. When a rule fires, the sound's onset is estimated from when its score
 * started rising (rules.trackRise), and the duck and phrase are scheduled for when that onset
 * reaches the speakers. Releases wait the full lookahead so the tail is not let through.
 */
(function () {
  "use strict";

  const SS = globalThis.SoundSwap;
  const { rules: R, settings: S, resampler: RS, classifier: C } = SS;

  const CLASSIFY_EVERY_MS = 100;
  const WINDOW_SEC = C.WINDOW_SAMPLES / RS.TARGET_RATE;
  // Speech synthesis takes a moment to start; ask for it this much earlier than the duck.
  const SPEECH_STARTUP_SEC = 0.15;
  const MAX_LOOKAHEAD_SEC = 2;
  const METER_EVERY_MS = 250;

  // ---------- state ----------
  let settings = S.defaultSettings();
  let ctx = null; // shared AudioContext
  let workletReady = null; // Promise<boolean>
  const graphs = new WeakMap(); // video -> { source, gain, tap }
  const videos = new Set(); // videos with a graph
  const ring = new RS.RingBuffer(C.WINDOW_SAMPLES);
  let classifier = null;
  let classifierLoading = null;
  let status = "loading"; // loading | listening | paused | no-video | off | error
  let errorMessage = "";
  let ruleStates = {}; // ruleId -> state
  let resolvedRules = []; // [{ rule, indices, unknown }]
  let currentGain = 1;
  let lastSwap = null; // { sound, phrase, at }
  let lastTop = [];
  let lastMeterSent = 0;
  let classifyTimer = null;
  let busy = false;
  const meterPorts = new Set();
  const pendingTimers = new Set(); // delayed speech/toasts, cleared when turned off

  const lookaheadSec = () => (settings.enabled ? settings.lookaheadMs / 1000 : 0);
  const riseAt = {}; // ruleId -> ms when its score began rising (null while low)

  function later(fn, sec) {
    if (sec <= 0) return fn();
    const id = setTimeout(() => {
      pendingTimers.delete(id);
      fn();
    }, sec * 1000);
    pendingTimers.add(id);
  }

  const log = (...args) => {
    if (settings.debug) console.log("[SoundSwap]", ...args);
  };
  const warn = (...args) => console.warn("[SoundSwap]", ...args);

  // ---------- settings ----------
  async function loadSettings() {
    const got = await chrome.storage.sync.get(S.STORAGE_KEY);
    applySettings(got[S.STORAGE_KEY]);
  }

  function applySettings(raw) {
    settings = S.normalizeSettings(raw);
    resolveRules();
    // Drop states for removed rules; keep the rest so a live edit does not re-fire.
    const next = {};
    for (const { rule } of resolvedRules) next[rule.id] = ruleStates[rule.id] || R.createRuleState();
    ruleStates = next;
    applyLookahead();
    if (!settings.enabled) {
      setGain(1, 0);
      for (const id of pendingTimers) clearTimeout(id);
      pendingTimers.clear();
      speechSynthesis.cancel();
    } else {
      // Turning on while a video is already playing: attach without waiting for the next "play".
      document.querySelectorAll("video").forEach((v) => {
        if (!v.paused && v.__soundswapOnPlay) v.__soundswapOnPlay();
      });
    }
    updateStatus();
    log("settings applied", settings);
  }

  function resolveRules() {
    if (!classifier || !classifier.classes.length) {
      resolvedRules = [];
      return;
    }
    resolvedRules = settings.rules
      .filter((r) => r.enabled && r.classes.length)
      .map((rule) => {
        const { indices, unknown } = SS.classmap.resolveNames(classifier.classes, rule.classes);
        if (unknown.length) warn(`rule ${rule.id}: unknown classes ignored:`, unknown);
        return { rule, indices, unknown };
      })
      .filter((r) => r.indices.length);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[S.STORAGE_KEY]) applySettings(changes[S.STORAGE_KEY].newValue);
  });

  // ---------- classifier ----------
  function ensureClassifier() {
    if (classifierLoading) return classifierLoading;
    classifier = new C.Classifier({
      modelUrl: chrome.runtime.getURL("model/model.json"),
      classMapUrl: chrome.runtime.getURL("model/yamnet_class_map.csv"),
      log: (...a) => console.info("[SoundSwap]", ...a),
    });
    classifierLoading = classifier
      .load()
      .then(() => {
        resolveRules();
        applySettings(settings); // re-resolve with class names now known
      })
      .catch((e) => {
        status = "error";
        errorMessage = `Model failed to load: ${e.message}`;
        warn(errorMessage, e);
        throw e;
      });
    return classifierLoading;
  }

  // ---------- audio graph ----------
  function ensureContext() {
    if (ctx) return ctx;
    ctx = new AudioContext({ latencyHint: "playback" });
    workletReady = ctx.audioWorklet
      .addModule(chrome.runtime.getURL("content/tap-worklet.js"))
      .then(() => true)
      .catch((e) => {
        warn("AudioWorklet blocked, using ScriptProcessor fallback", e);
        return false;
      });
    return ctx;
  }

  async function attach(video) {
    if (graphs.has(video)) return graphs.get(video);
    const ac = ensureContext();
    let source;
    try {
      source = ac.createMediaElementSource(video);
    } catch (e) {
      // Another script already owns this element's audio; we cannot tap it.
      warn("createMediaElementSource failed", e);
      return null;
    }
    const delay = ac.createDelay(MAX_LOOKAHEAD_SEC);
    delay.delayTime.value = lookaheadSec();
    const gain = ac.createGain();
    gain.gain.value = currentGain;
    const mute = ac.createGain();
    source.connect(delay).connect(gain).connect(mute).connect(ac.destination);

    const graph = { source, delay, gain, mute, tap: null };
    graphs.set(video, graph);
    videos.add(video);

    const useWorklet = await workletReady;
    if (useWorklet) {
      const node = new AudioWorkletNode(ac, "soundswap-tap", {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCountMode: "explicit",
        channelCount: 2,
      });
      node.port.onmessage = (ev) => onSamples(video, ev.data);
      source.connect(node);
      graph.tap = node;
    } else {
      const resampler = new RS.Resampler(ac.sampleRate);
      const node = ac.createScriptProcessor(4096, 2, 1);
      node.onaudioprocess = (ev) => {
        const ib = ev.inputBuffer;
        const chans = [];
        for (let c = 0; c < ib.numberOfChannels; c++) chans.push(ib.getChannelData(c));
        onSamples(video, resampler.process(chans));
      };
      // ScriptProcessor only runs when connected to the destination; route through a muted gain.
      const sink = ac.createGain();
      sink.gain.value = 0;
      source.connect(node).connect(sink).connect(ac.destination);
      graph.tap = node;
    }
    log("attached to video", video);
    return graph;
  }

  function onSamples(video, samples) {
    if (!video.paused) ring.push(samples);
  }

  function applyLookahead() {
    if (!ctx) return;
    const sec = lookaheadSec();
    for (const v of videos) {
      const d = graphs.get(v)?.delay;
      if (d && Math.abs(d.delayTime.value - sec) > 1e-3) {
        d.delayTime.setValueAtTime(sec, ctx.currentTime);
        muteFor(v, sec); // the delay line holds audio from the old setting
      }
    }
  }

  /** Silence a video's output while its delay line still holds stale audio (after a seek). */
  function muteFor(video, sec) {
    const m = graphs.get(video)?.mute;
    if (!m || !ctx || sec <= 0) return;
    const t = ctx.currentTime;
    m.gain.cancelScheduledValues(t);
    m.gain.setValueAtTime(0, t);
    m.gain.setTargetAtTime(1, t + sec, 0.02);
  }

  function setGain(target, fadeMs, offsetSec = 0) {
    if (!ctx) {
      currentGain = target;
      return;
    }
    if (Math.abs(target - currentGain) < 1e-4) return;
    currentGain = target;
    const t = ctx.currentTime + offsetSec;
    const tau = Math.max(fadeMs, 1) / 1000 / 3; // ~95% of the way after fadeMs
    for (const v of videos) {
      const g = graphs.get(v)?.gain;
      if (!g) continue;
      g.gain.cancelScheduledValues(t);
      g.gain.setTargetAtTime(target, t, tau);
    }
  }

  // ---------- video discovery ----------
  function watchVideo(video) {
    if (video.__soundswapWatched) return;
    video.__soundswapWatched = true;
    const onPlay = async () => {
      if (!settings.enabled) return;
      ensureClassifier().catch(() => {});
      await attach(video);
      if (ctx && ctx.state === "suspended") await ctx.resume().catch(() => {});
      startLoop();
      updateStatus();
    };
    video.__soundswapOnPlay = onPlay;
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", updateStatus);
    video.addEventListener("seeking", () => {
      ring.clear();
      muteFor(video, lookaheadSec());
    });
    if (!video.paused) onPlay();
  }

  function scan() {
    document.querySelectorAll("video").forEach(watchVideo);
    updateStatus();
  }

  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.tagName === "VIDEO") watchVideo(n);
        else if (n.querySelectorAll) n.querySelectorAll("video").forEach(watchVideo);
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener("yt-navigate-finish", () => {
    ring.clear();
    scan();
  });

  // ---------- main loop ----------
  function playingVideo() {
    for (const v of videos) if (!v.paused && v.isConnected) return v;
    return null;
  }

  function updateStatus() {
    if (status === "error") return;
    if (!settings.enabled) status = "off";
    else if (!document.querySelector("video")) status = "no-video";
    else if (classifierLoading && !classifier?.model) status = "loading";
    else if (playingVideo()) status = "listening";
    else status = "paused";
  }

  function startLoop() {
    if (classifyTimer) return;
    classifyTimer = setInterval(tick, CLASSIFY_EVERY_MS);
  }

  async function tick() {
    updateStatus();
    if (busy || !settings.enabled || !classifier?.model || !playingVideo() || !ring.isFull()) return;
    busy = true;
    try {
      const scores = await classifier.classify(ring.read());
      const now = performance.now();
      let fadeMs = 80;
      let duckOffset = Infinity;
      for (const { rule, indices } of resolvedRules) {
        const raw = R.ruleScore(scores, indices);
        riseAt[rule.id] = R.trackRise(riseAt[rule.id] ?? null, raw, rule.advanced.threshold, now);
        const { state, events } = R.stepRule(ruleStates[rule.id] || R.createRuleState(), raw, rule.advanced, now);
        ruleStates[rule.id] = state;
        if (R.isDucking(state)) fadeMs = Math.min(fadeMs, rule.advanced.fadeMs);
        if (events.includes("start")) {
          const offset = R.onsetOffsetSec({
            riseAt: riseAt[rule.id],
            now,
            lookaheadSec: lookaheadSec(),
            windowSec: WINDOW_SEC,
            slackSec: (CLASSIFY_EVERY_MS + 100) / 1000,
            marginSec: Math.max(0.05, rule.advanced.fadeMs / 1000),
          });
          duckOffset = Math.min(duckOffset, offset);
          onRuleStart(rule, scores, indices, offset, now);
        }
        if (events.includes("end")) log(`rule ${rule.id} released`);
      }
      const target = R.targetGain(
        resolvedRules.map((r) => r.rule),
        ruleStates
      );
      // Ducking: land on the estimated onset. Releasing: wait until the audio now in the
      // delay line, which may still hold the sound's tail, has played out.
      const offset = target < currentGain ? (Number.isFinite(duckOffset) ? duckOffset : 0) : lookaheadSec();
      setGain(target, fadeMs, offset);

      lastTop = classifier.topK(scores, 5);
      if (settings.debug) {
        log(
          `${classifier.lastInferenceMs.toFixed(0)} ms`,
          lastTop.map((t) => `${t.name} ${(t.score * 100).toFixed(0)}%`).join(", ")
        );
      }
      sendMeter();
    } catch (e) {
      warn("classification failed", e);
    } finally {
      busy = false;
    }
  }

  function onRuleStart(rule, scores, indices, offset, now) {
    // Name the class that actually triggered (highest among the rule's classes).
    let best = indices[0];
    for (const i of indices) if (scores[i] > scores[best]) best = i;
    const sound = classifier.classes[best]?.name ?? rule.classes[0];
    const phrase = rule.action === "say" ? R.renderPhrase(rule.say.text, sound) : "";
    const rise = riseAt[rule.id];
    const detectMs = rise == null ? null : now - rise + CLASSIFY_EVERY_MS;
    const late = detectMs != null && detectMs / 1000 > lookaheadSec();
    log(
      `rule ${rule.id} fired on ${sound}`,
      phrase,
      `| detected ~${detectMs == null ? "?" : Math.round(detectMs)} ms after onset,`,
      `swap in ${offset.toFixed(2)} s`,
      late ? "| LATE: raise Lookahead above the detection time" : ""
    );
    later(() => {
      if (!settings.enabled) return;
      if (phrase) speak(phrase, rule.say);
      lastSwap = { sound, phrase, action: rule.action, at: Date.now() };
      if (settings.showToast) toast(rule.action === "say" ? `${sound} → "${phrase}"` : `${sound} → ${rule.action}`);
      sendMeter(true);
    }, Math.max(0, offset - (phrase ? SPEECH_STARTUP_SEC : 0)));
  }

  function speak(text, opts) {
    if (!text) return;
    const u = new SpeechSynthesisUtterance(text);
    if (opts.voice) {
      const v = speechSynthesis.getVoices().find((x) => x.name === opts.voice);
      if (v) u.voice = v;
    }
    u.rate = opts.rate;
    u.pitch = opts.pitch;
    speechSynthesis.speak(u); // queued, so overlapping rules play in order
  }

  // ---------- toast ----------
  let toastHost = null;
  let toastTimer = null;
  function toast(text) {
    if (!toastHost) {
      toastHost = document.createElement("div");
      toastHost.style.cssText = "position:fixed;z-index:2147483647;left:50%;bottom:72px;transform:translateX(-50%);pointer-events:none";
      const shadow = toastHost.attachShadow({ mode: "closed" });
      shadow.innerHTML = `<style>
        div{font:500 14px/1.3 system-ui,sans-serif;color:#fff;background:rgba(20,20,20,.85);
        padding:8px 14px;border-radius:999px;opacity:0;transition:opacity .2s}
        div.on{opacity:1}</style><div></div>`;
      toastHost._el = shadow.querySelector("div");
      document.documentElement.appendChild(toastHost);
    }
    const el = toastHost._el;
    el.textContent = `SoundSwap: ${text}`;
    el.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("on"), 2000);
  }

  // ---------- popup live meter ----------
  function meterPayload() {
    return {
      type: "meter",
      status,
      error: errorMessage,
      top: lastTop.map(({ index, name, score }) => ({ index, name, score })),
      lastSwap,
      inferenceMs: classifier?.lastInferenceMs ?? 0,
      backend: classifier?.backend ?? null,
    };
  }

  function sendMeter(force = false) {
    if (!meterPorts.size) return;
    const now = performance.now();
    if (!force && now - lastMeterSent < METER_EVERY_MS) return;
    lastMeterSent = now;
    const msg = meterPayload();
    for (const p of meterPorts) {
      try {
        p.postMessage(msg);
      } catch {
        meterPorts.delete(p);
      }
    }
  }

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "soundswap-meter") return;
    meterPorts.add(port);
    port.onDisconnect.addListener(() => meterPorts.delete(port));
    updateStatus();
    port.postMessage(meterPayload());
  });

  // ---------- start ----------
  loadSettings()
    .then(scan)
    .catch((e) => warn("init failed", e));
})();
