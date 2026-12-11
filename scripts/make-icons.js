#!/usr/bin/env node
// Renders the toolbar icons (16/48/128 px PNG) with no dependencies.
// Design: rounded square, white speaker with two sound waves, one swapped to a speech bubble dot.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y, size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Signed distance helpers in unit space (0..1).
const sdRoundBox = (px, py, cx, cy, hw, hh, r) => {
  const qx = Math.abs(px - cx) - hw + r, qy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const sdArc = (px, py, cx, cy, radius, thick, maxAngle) => {
  const ang = Math.atan2(py - cy, px - cx);
  if (Math.abs(ang) > maxAngle) {
    // distance to arc end caps
    const ex = cx + radius * Math.cos(maxAngle), ey1 = cy + radius * Math.sin(maxAngle), ey2 = cy - radius * Math.sin(maxAngle);
    return Math.min(Math.hypot(px - ex, py - ey1), Math.hypot(px - ex, py - ey2)) - thick;
  }
  return Math.abs(Math.hypot(px - cx, py - cy) - radius) - thick;
};
const sdSpeaker = (px, py) => {
  // box + trapezoid cone
  const box = sdRoundBox(px, py, 0.27, 0.5, 0.07, 0.1, 0.02);
  const t = (px - 0.3) / 0.16; // 0..1 across the cone
  let cone = Infinity;
  if (t >= 0 && t <= 1) {
    const half = 0.1 + t * 0.14;
    cone = Math.abs(py - 0.5) - half;
    cone = Math.max(cone, -Math.min(px - 0.3, 0.46 - px));
  } else cone = Math.min(Math.abs(px - 0.3), Math.abs(px - 0.46)) + 0.001 + Math.max(0, Math.abs(py - 0.5) - 0.24);
  return Math.min(box, cone);
};

function pixel(x, y, size) {
  const ss = 4; // supersampling
  let bgA = 0, fgA = 0;
  for (let sy = 0; sy < ss; sy++)
    for (let sx = 0; sx < ss; sx++) {
      const px = (x + (sx + 0.5) / ss) / size, py = (y + (sy + 0.5) / ss) / size;
      if (sdRoundBox(px, py, 0.5, 0.5, 0.47, 0.47, 0.2) <= 0) {
        bgA++;
        const fg = Math.min(
          sdSpeaker(px, py),
          sdArc(px, py, 0.46, 0.5, 0.14, 0.035, 0.9),
          Math.hypot(px - 0.78, py - 0.5) - 0.07
        );
        if (fg <= 0) fgA++;
      }
    }
  const n = ss * ss;
  const a = bgA / n, f = fgA / Math.max(bgA, 1);
  const bg = [59, 91, 219];
  const col = bg.map((c) => Math.round(c * (1 - f) + 255 * f));
  return [...col, Math.round(a * 255)];
}

const out = path.join(__dirname, "..", "extension", "icons");
fs.mkdirSync(out, { recursive: true });
for (const s of [16, 48, 128]) {
  fs.writeFileSync(path.join(out, `${s}.png`), png(s, pixel));
  console.log(`wrote icons/${s}.png`);
}
