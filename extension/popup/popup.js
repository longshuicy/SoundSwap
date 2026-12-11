/* SoundSwap popup: master switch, live meter, rule toggles. */
(function () {
  "use strict";

  const S = globalThis.SoundSwap.settings;
  const $ = (sel) => document.querySelector(sel);
  let settings = S.defaultSettings();
  let lastMeter = null;

  const STATUS_TEXT = {
    listening: "Listening on this tab",
    paused: "Paused",
    "no-video": "No video on this page",
    loading: "Loading sound model…",
    off: "SoundSwap is off",
  };

  async function load() {
    const got = await chrome.storage.sync.get(S.STORAGE_KEY);
    settings = S.normalizeSettings(got[S.STORAGE_KEY]);
    render();
  }

  function save() {
    return chrome.storage.sync.set({ [S.STORAGE_KEY]: settings });
  }

  function render() {
    $("#master").checked = settings.enabled;
    const ul = $("#rules");
    ul.innerHTML = "";
    if (!settings.rules.length) ul.innerHTML = `<li class="muted">No rules. Add one in settings.</li>`;
    for (const rule of settings.rules) {
      const li = document.createElement("li");
      const what = rule.action === "say" ? `“${rule.say.text}”` : rule.action === "mute" ? "Mute" : `Lower to ${rule.volume}%`;
      li.innerHTML = `<label class="switch small"><input type="checkbox"><span></span></label>
        <div class="desc"><div></div><div class="muted"></div></div>`;
      const cb = li.querySelector("input");
      cb.checked = rule.enabled;
      cb.setAttribute("aria-label", `Rule ${rule.classes.join(", ") || "(no sound)"} on/off`);
      cb.addEventListener("change", () => {
        rule.enabled = cb.checked;
        save();
      });
      li.querySelector(".desc div").textContent = rule.classes.join(", ") || "(no sound chosen)";
      li.querySelector(".desc .muted").textContent = what;
      ul.appendChild(li);
    }
    renderMeter();
  }

  function renderMeter() {
    const m = lastMeter;
    const status = $("#status");
    if (!m) return;
    status.className = "status" + (m.status === "listening" ? " ok" : m.status === "error" ? " err" : "");
    status.textContent = m.status === "error" ? m.error : STATUS_TEXT[m.status] || m.status;

    // name -> lowest threshold among enabled rules that include it
    const ruled = new Map();
    for (const r of settings.rules) {
      if (!r.enabled) continue;
      for (const c of r.classes) ruled.set(c, Math.min(ruled.get(c) ?? 1, r.advanced.threshold));
    }
    const ul = $("#meter");
    ul.innerHTML = "";
    if (!m.top.length) ul.innerHTML = `<li class="muted">Play a video to see what the model hears.</li>`;
    for (const t of m.top) {
      const li = document.createElement("li");
      const th = ruled.get(t.name);
      if (th !== undefined) li.className = "hit";
      li.innerHTML = `<span class="name"></span><span class="track"><span class="fill"></span></span><span class="pct"></span>`;
      li.querySelector(".name").textContent = t.name;
      li.querySelector(".name").title = t.name;
      li.querySelector(".fill").style.width = `${Math.round(t.score * 100)}%`;
      li.querySelector(".pct").textContent = `${Math.round(t.score * 100)}%`;
      if (th !== undefined) {
        const tick = document.createElement("span");
        tick.className = "tick";
        tick.style.left = `${th * 100}%`;
        tick.title = `Threshold ${th}`;
        li.querySelector(".track").appendChild(tick);
      }
      ul.appendChild(li);
    }

    const ls = m.lastSwap;
    $("#last-swap").textContent = ls
      ? `Last swap: ${ls.sound} → ${ls.phrase ? `“${ls.phrase}”` : ls.action} ${ago(ls.at)}`
      : "";
  }

  function ago(ts) {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return `${s} s ago`;
    return `${Math.round(s / 60)} min ago`;
  }

  async function connect() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !/^https:\/\/www\.youtube\.com\//.test(tab.url || "")) {
      $("#status").textContent = "Open a YouTube video to use SoundSwap.";
      return;
    }
    try {
      const port = chrome.tabs.connect(tab.id, { name: "soundswap-meter" });
      port.onMessage.addListener((msg) => {
        if (msg.type === "meter") {
          lastMeter = msg;
          renderMeter();
        }
      });
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        if (!lastMeter) $("#status").textContent = "Reload this YouTube tab to start SoundSwap.";
      });
    } catch {
      $("#status").textContent = "Reload this YouTube tab to start SoundSwap.";
    }
  }

  $("#master").addEventListener("change", (e) => {
    settings.enabled = e.target.checked;
    save();
  });
  $("#open-settings").addEventListener("click", (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[S.STORAGE_KEY]) {
      settings = S.normalizeSettings(changes[S.STORAGE_KEY].newValue);
      render();
    }
  });

  load().then(connect);
})();
