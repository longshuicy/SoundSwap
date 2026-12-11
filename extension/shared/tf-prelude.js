/*
 * Must load before lib/tf.min.js.
 * tf.min.js (strict mode) runs `try { regeneratorRuntime = r } catch { Function("r", "regeneratorRuntime = r")(r) }`.
 * With no such global the assignment throws, and the Function() fallback is blocked by the
 * Manifest V3 content-script CSP (no 'unsafe-eval'), which aborts tf.min.js half-initialized
 * ("tf.setBackend is not a function"). Declaring the global up front keeps it on the safe path.
 */
if (!("regeneratorRuntime" in globalThis)) globalThis.regeneratorRuntime = undefined;
