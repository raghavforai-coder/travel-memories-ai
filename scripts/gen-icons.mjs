// Minimal PNG encoder (zlib + CRC32) — draws the Travel Memories mark.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const CRC_TABLE = (() => {
  const t = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const lerp = (a, b, t) => a + (b - a) * t;

function render(size, maskable = false) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const rad = size * 0.22;
  const inRounded = (x, y) => {
    if (maskable) return true;
    const dx = Math.max(rad - x, x - (size - 1 - rad), 0);
    const dy = Math.max(rad - y, y - (size - 1 - rad), 0);
    if (x < rad && y < rad) return (x - rad) ** 2 + (y - rad) ** 2 <= rad * rad;
    if (x >= size - rad && y < rad) return (x - (size - 1 - rad)) ** 2 + (y - rad) ** 2 <= rad * rad;
    if (x < rad && y >= size - rad) return (x - rad) ** 2 + (y - (size - 1 - rad)) ** 2 <= rad * rad;
    if (x >= size - rad && y >= size - rad) return (x - (size - 1 - rad)) ** 2 + (y - (size - 1 - rad)) ** 2 <= rad * rad;
    void dx; void dy;
    return true;
  };
  // mountain silhouettes: polygons as functions of x (fraction) -> min y (fraction from top) boundary
  const ridge1 = (fx) => 0.58 - 0.20 * Math.exp(-((fx - 0.28) ** 2) / 0.02) - 0.13 * Math.exp(-((fx - 0.68) ** 2) / 0.025);
  const ridge2 = (fx) => 0.74 - 0.16 * Math.exp(-((fx - 0.38) ** 2) / 0.03) - 0.12 * Math.exp(-((fx - 0.82) ** 2) / 0.03);
  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      const o = rowOff + 1 + x * 4;
      const fx = x / size, fy = y / size;
      if (!inRounded(x, y)) { raw[o + 3] = 0; continue; }
      // bg diagonal gradient #2e2a27 -> #171412
      let r = lerp(46, 23, (fx + fy) / 2), g = lerp(42, 20, (fx + fy) / 2), b = lerp(39, 18, (fx + fy) / 2);
      // sun
      const sd = Math.hypot(fx - 0.5, (fy - 0.40) * 1.0);
      if (sd < 0.135) {
        const t = fy / 0.55;
        r = lerp(245, 180, Math.min(1, t)); g = lerp(158, 83, Math.min(1, t)); b = lerp(11, 9, Math.min(1, t));
      }
      // sparkle (diamond) top-left area
      const sp = Math.abs(fx - 0.26) + Math.abs(fy - 0.24);
      if (sp < 0.045) { const a = 1 - sp / 0.045; r = lerp(r, 250, a); g = lerp(g, 247, a); b = lerp(b, 242, a); }
      // ridges (drawn over sun lower part)
      if (fy >= ridge1(fx)) { r = lerp(r, 210, 0.18); g = lerp(g, 196, 0.18); b = lerp(b, 176, 0.18); if (fy >= ridge1(fx) + 0.001) { r = 122; g = 112; b = 100; } }
      if (fy >= ridge2(fx)) { r = 250; g = 247; b = 242; }
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/icon-192.png', render(192));
writeFileSync('public/icons/icon-512.png', render(512));
writeFileSync('public/icons/icon-maskable.png', render(512, true));
console.log('icons written');
