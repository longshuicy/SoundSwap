/* SoundSwap settings page. Every edit saves to chrome.storage.sync (debounced). */
(function () {
  "use strict";

  const SS = globalThis.SoundSwap;
  const S = SS.settings;
  const $ = (sel, el = document) => el.querySelector(sel);

  let settings = S.defaultSettings();
  let classes = [];
  let voices = [];
  let saveTimer = null;
  const ownWrites = new Set(); // JSON of values this page wrote, to ignore their change events

  // ---------- storage ----------
  async function load() {
    const got = await chrome.storage.sync.get(S.STORAGE_KEY);
    settings = S.normalizeSettings(got[S.STORAGE_KEY]);
    if (!got[S.STORAGE_KEY]) await save(true);
  }

  function save(now = false) {
    clearTimeout(saveTimer);
    const write = async () => {
      const json = JSON.stringify(settings);
      ownWrites.add(json);
      setTimeout(() => ownWrites.delete(json), 5000);
      try {
        await chrome.storage.sync.set({ [S.STORAGE_KEY]: settings });
        $("#saved").textContent = `Saved ${new Date().toLocaleTimeString()}`;
      } catch (e) {
        $("#saved").textContent = `Could not save: ${e.message}`;
      }
    };
    if (now) return write();
    saveTimer = setTimeout(write, 600); // storage.sync allows ~120 writes/min
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" || !changes[S.STORAGE_KEY]) return;
    const incoming = S.normalizeSettings(changes[S.STORAGE_KEY].newValue);
    if (ownWrites.has(JSON.stringify(incoming))) return; // our own write
    // Changed elsewhere (popup toggle, another device): re-render.
    settings = incoming;
    render();
  });

  // ---------- class map + voices ----------
  async function loadClasses() {
    try {
      const r = await fetch(chrome.runtime.getURL("model/yamnet_class_map.csv"));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      classes = SS.classmap.parseClassMap(await r.text());
    } catch (e) {
      const w = $("#classmap-warning");
      w.hidden = false;
      w.textContent =
        "Could not load model/yamnet_class_map.csv. Run scripts/fetch-assets.sh, then reload the extension.";
    }
  }

  function loadVoices() {
    return new Promise((resolve) => {
      const got = speechSynthesis.getVoices();
      if (got.length) return resolve(got);
      speechSynthesis.addEventListener("voiceschanged", () => resolve(speechSynthesis.getVoices()), { once: true });
      setTimeout(() => resolve(speechSynthesis.getVoices()), 1500);
    });
  }

  // ---------- rendering ----------
  function render() {
    $("#g-enabled").checked = settings.enabled;
    $("#g-toast").checked = settings.showToast;
    $("#g-debug").checked = settings.debug;
    $("#g-lookahead").value = settings.lookaheadMs;
    const host = $("#rules");
    host.innerHTML = "";
    if (!settings.rules.length) {
      host.innerHTML = `<p class="muted">No rules yet. Add one or pick a preset.</p>`;
    }
    settings.rules.forEach((rule) => host.appendChild(renderRule(rule)));
  }

  function renderRule(rule) {
    const node = $("#rule-template").content.firstElementChild.cloneNode(true);
    const update = (fn) => {
      fn(rule);
      Object.assign(rule, S.normalizeRule(rule));
      sync();
      save();
    };

    // enabled + delete
    const en = $(".r-enabled", node);
    en.checked = rule.enabled;
    en.addEventListener("change", () => update((r) => (r.enabled = en.checked)));
    $(".r-delete", node).addEventListener("click", () => {
      settings.rules = settings.rules.filter((r) => r.id !== rule.id);
      save();
      render();
    });

    // sound combobox
    const unknownEl = $(".unknown", node);
    const showUnknown = () => {
      const unknown = classes.length ? rule.classes.filter((n) => !classes.some((c) => c.name === n)) : [];
      unknownEl.hidden = !unknown.length;
      unknownEl.textContent = unknown.length ? `Unknown sound name(s), ignored: ${unknown.join(", ")}` : "";
    };
    new SS.SoundCombobox($(".combo-host", node), {
      classes,
      popular: SS.classmap.POPULAR,
      selected: rule.classes,
      onChange: (names) => {
        update((r) => (r.classes = names));
        showUnknown();
      },
    });
    showUnknown();

    // action segmented control
    const group = `action-${rule.id}`;
    node.querySelectorAll(".seg input").forEach((inp) => {
      inp.name = group;
      inp.checked = inp.value === rule.action;
      inp.addEventListener("change", () => update((r) => (r.action = inp.value)));
    });

    // say text
    const text = $(".r-text", node);
    text.value = rule.say.text;
    text.addEventListener("input", () => update((r) => (r.say.text = text.value)));
    $(".r-preview", node).addEventListener("click", () => {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(rule.say.text.replace(/\{sound\}/g, rule.classes[0] || "Doorbell"));
      const v = voices.find((x) => x.name === rule.say.voice);
      if (v) u.voice = v;
      u.rate = rule.say.rate;
      u.pitch = rule.say.pitch;
      speechSynthesis.speak(u);
    });

    // voice
    const voiceSel = $(".r-voice", node);
    voiceSel.innerHTML = `<option value="">System default</option>`;
    for (const v of voices) {
      const o = document.createElement("option");
      o.value = v.name;
      o.textContent = `${v.name} (${v.lang})`;
      voiceSel.appendChild(o);
    }
    voiceSel.value = rule.say.voice || "";
    voiceSel.addEventListener("change", () => update((r) => (r.say.voice = voiceSel.value || null)));

    // sliders with live output
    bindRange(node, ".r-rate", ".r-rate-out", () => rule.say.rate, (v) => update((r) => (r.say.rate = v)), (v) => `${v.toFixed(1)}×`);
    bindRange(node, ".r-pitch", ".r-pitch-out", () => rule.say.pitch, (v) => update((r) => (r.say.pitch = v)), (v) => v.toFixed(1));
    bindRange(node, ".r-volume", ".r-volume-out", () => rule.volume, (v) => update((r) => (r.volume = v)), (v) => (v === 0 ? "0% (mute)" : `${v}%`));

    // advanced
    const th = $(".r-threshold", node);
    const thNum = $(".r-threshold-num", node);
    th.value = thNum.value = rule.advanced.threshold;
    th.addEventListener("input", () => {
      thNum.value = th.value;
      update((r) => (r.advanced.threshold = Number(th.value)));
    });
    thNum.addEventListener("change", () => {
      update((r) => (r.advanced.threshold = Number(thNum.value)));
      th.value = thNum.value = rule.advanced.threshold;
    });
    bindNumber(node, ".r-cooldown", () => rule.advanced.cooldownSec, (v) => update((r) => (r.advanced.cooldownSec = v)));
    bindNumber(node, ".r-release", () => rule.advanced.releaseSec, (v) => update((r) => (r.advanced.releaseSec = v)));
    bindNumber(node, ".r-fade", () => rule.advanced.fadeMs, (v) => update((r) => (r.advanced.fadeMs = v)));

    function sync() {
      node.classList.toggle("disabled", !rule.enabled);
      $(".say-only", node).hidden = rule.action !== "say";
      $(".volume-field", node).hidden = rule.action === "mute";
    }
    sync();
    return node;
  }

  function bindRange(node, sel, outSel, get, set, fmt) {
    const inp = $(sel, node);
    const out = $(outSel, node);
    inp.value = get();
    out.textContent = fmt(get());
    inp.addEventListener("input", () => {
      set(Number(inp.value));
      out.textContent = fmt(get());
    });
  }

  function bindNumber(node, sel, get, set) {
    const inp = $(sel, node);
    inp.value = get();
    inp.addEventListener("change", () => {
      set(Number(inp.value));
      inp.value = get(); // show the clamped value
    });
  }

  // ---------- global controls ----------
  function wireGlobal() {
    $("#g-enabled").addEventListener("change", (e) => {
      settings.enabled = e.target.checked;
      save();
    });
    $("#g-toast").addEventListener("change", (e) => {
      settings.showToast = e.target.checked;
      save();
    });
    $("#g-debug").addEventListener("change", (e) => {
      settings.debug = e.target.checked;
      save();
    });
    $("#g-lookahead").addEventListener("change", (e) => {
      const [lo, hi] = S.LIMITS.lookaheadMs;
      const n = Number(e.target.value);
      settings.lookaheadMs = Number.isFinite(n) ? Math.round(Math.min(hi, Math.max(lo, n))) : S.LOOKAHEAD_DEFAULT_MS;
      e.target.value = settings.lookaheadMs;
      save();
    });
    $("#add-rule").addEventListener("click", () => {
      settings.rules.push(S.makeRule());
      save();
      render();
      const cards = document.querySelectorAll(".rule");
      cards[cards.length - 1]?.querySelector("input[role=combobox]")?.focus();
    });
    document.querySelectorAll("[data-preset]").forEach((b) =>
      b.addEventListener("click", () => {
        const rule = S.PRESETS[b.dataset.preset]();
        if (settings.rules.some((r) => r.id === rule.id)) rule.id = S.makeRule().id;
        settings.rules.push(rule);
        save();
        render();
      })
    );
    $("#export").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(settings, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "soundswap-rules.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    $("#import").addEventListener("click", () => $("#import-file").click());
    $("#import-file").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      try {
        settings = S.normalizeSettings(JSON.parse(await file.text()));
        await save(true);
        render();
      } catch (err) {
        $("#saved").textContent = `Import failed: ${err.message}`;
      }
    });
    $("#reset").addEventListener("click", async () => {
      if (!confirm("Replace all rules and settings with the defaults?")) return;
      settings = S.defaultSettings();
      await save(true);
      render();
    });
  }

  // ---------- start ----------
  (async () => {
    wireGlobal();
    [voices] = await Promise.all([loadVoices(), loadClasses(), load()]);
    render();
  })();
})();
