#!/usr/bin/env node
// Removes the three Function() (eval) calls from tf.min.js so it can run in a
// Manifest V3 content script, whose CSP has no 'unsafe-eval'. If any of them is
// reached, Chrome throws EvalError and tf.min.js stops half-loaded
// ("tf.setBackend is not a function"). Each replacement does the same thing without eval.
// Usage: node scripts/patch-tfjs.js [path/to/tf.min.js]   (idempotent)
"use strict";
const fs = require("fs");
const path = require("path");

const file = process.argv[2] || path.join(__dirname, "..", "extension", "lib", "tf.min.js");
const PATCHES = [
  // regenerator-runtime: sets a global in sloppy mode.
  ['Function("r","regeneratorRuntime = r")(t)', "globalThis.regeneratorRuntime=t"],
  // core-js global lookup fallback.
  ['Function("return this")()', "globalThis"],
  // core-js Node-only require helper; never needed in a browser.
  ["Function('return require(\"'+e+'\")')()", "void 0"],
];

let src = fs.readFileSync(file, "utf8");
let changed = 0;
for (const [from, to] of PATCHES) {
  const n = src.split(from).length - 1;
  if (n > 0) {
    src = src.split(from).join(to);
    changed += n;
  }
}
const left = (src.match(/\bFunction\(\s*["']/g) || []).length;
if (left) {
  console.error(`patch-tfjs: ${left} Function("...") call(s) still in ${file}; TF.js version changed?`);
  process.exit(1);
}
fs.writeFileSync(file, src);
console.log(`patch-tfjs: ${changed ? `removed ${changed} eval call(s)` : "already patched"} in ${path.basename(file)}`);
