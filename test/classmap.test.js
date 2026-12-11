const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../extension/shared/classmap.js");

const CSV = `index,mid,display_name
0,/m/09x0r,Speech
20,/t/dd00002,"Baby cry, infant cry"
349,/m/03wwcy,Doorbell
350,/m/07r67yg,Ding-dong
200,/m/0395lw,Bicycle bell
`;

test("parses quoted names with commas", () => {
  const rows = C.parseClassMap(CSV);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[1], { index: 20, mid: "/t/dd00002", name: "Baby cry, infant cry" });
});

test("search is case-insensitive substring", () => {
  const rows = C.parseClassMap(CSV);
  assert.deepEqual(C.searchClasses(rows, "BELL").map((r) => r.name), ["Doorbell", "Bicycle bell"]);
  assert.equal(C.searchClasses(rows, "").length, 5);
});

test("resolveNames flags unknown names", () => {
  const rows = C.parseClassMap(CSV);
  assert.deepEqual(C.resolveNames(rows, ["Doorbell", "Nope"]), { indices: [349], unknown: ["Nope"] });
});
