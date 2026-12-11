/*
 * YAMNet class map: parse yamnet_class_map.csv and search class names.
 * CSV columns: index,mid,display_name (display names may be quoted and contain commas).
 */
(function (root) {
  "use strict";

  const POPULAR = Object.freeze([
    "Doorbell",
    "Ding-dong",
    "Knock",
    "Meow",
    "Bark",
    "Telephone bell ringing",
    "Alarm clock",
    "Siren",
    "Baby cry, infant cry",
  ]);

  function parseCsvLine(line) {
    const out = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          quoted = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        quoted = true;
      } else if (ch === ",") {
        out.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  }

  /** @returns {{index:number, mid:string, name:string}[]} */
  function parseClassMap(csvText) {
    const lines = String(csvText).split(/\r?\n/).filter((l) => l.trim() !== "");
    const rows = [];
    for (let i = 0; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]);
      if (i === 0 && cols[0] === "index") continue; // header
      const index = Number(cols[0]);
      if (!Number.isInteger(index)) continue;
      rows.push({ index, mid: cols[1], name: cols.slice(2).join(",") });
    }
    return rows;
  }

  /** Case-insensitive substring match anywhere in the name. */
  function searchClasses(classes, query) {
    const q = String(query ?? "").trim().toLowerCase();
    if (!q) return classes.slice();
    return classes.filter((c) => c.name.toLowerCase().includes(q));
  }

  /**
   * Resolve stored class names to indices.
   * @returns {{ indices:number[], unknown:string[] }}
   */
  function resolveNames(classes, names) {
    const byName = new Map(classes.map((c) => [c.name, c.index]));
    const indices = [];
    const unknown = [];
    for (const n of names || []) {
      if (byName.has(n)) indices.push(byName.get(n));
      else unknown.push(n);
    }
    return { indices, unknown };
  }

  const api = { POPULAR, parseCsvLine, parseClassMap, searchClasses, resolveNames };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SoundSwap = Object.assign(root.SoundSwap || {}, { classmap: api });
})(typeof globalThis !== "undefined" ? globalThis : this);
