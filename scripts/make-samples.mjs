// Generates sample "trip" photos (procedural scenic PNGs) for instant demo/testing.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type, 'ascii'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); }
const lerp = (a, b, t) => a + (b - a) * t;
const mix3 = (c1, c2, t) => [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];

function seededRand(seed) { let s = seed * 9301 + 49297; return () => { s = (s * 233280 + 9301) % 233280; return ((s / 233280) + 1) % 1; }; }

function renderScene({ w = 540, h = 760, skyTop, skyBot, sun, sunPos, ridges, grain = 7, seed = 1, shiftX = 0 }) {
  const rnd = seededRand(seed);
  const raw = Buffer.alloc((w * 4 + 1) * h);
  const ridgeFns = ridges.map((r) => {
    const peaks = Array.from({ length: 5 }, () => ({ x: rnd(), amp: 0.05 + rnd() * 0.16, wid: 0.02 + rnd() * 0.05 }));
    return { ...r, peaks, base: r.base };
  });
  for (let y = 0; y < h; y++) {
    const fy = y / h;
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const fx = x / w;
      let [r, g, b] = mix3(skyTop, skyBot, Math.pow(fy, 0.8));
      const sd = Math.hypot((fx - sunPos[0]) * (w / h), fy - sunPos[1]);
      if (sd < 0.16) { const t = Math.min(1, sd / 0.16); const glow = 1 - t * 0.55; r = lerp(r, sun[0], glow); g = lerp(g, sun[1], glow); b = lerp(b, sun[2], glow); }
      const sx = fx + shiftX;
      for (const rg of ridgeFns) {
        let top = rg.base;
        for (const p of rg.peaks) top -= p.amp * Math.exp(-(((sx - p.x) ** 2) / (2 * p.wid * p.wid)));
        if (fy >= top) {
          const depth = Math.min(1, (fy - top) * 2.2);
          const c = mix3(rg.light, rg.dark, depth);
          r = c[0]; g = c[1]; b = c[2];
        }
      }
      const n = (rnd() - 0.5) * 2 * grain;
      const o = y * (w * 4 + 1) + 1 + x * 4;
      raw[o] = Math.max(0, Math.min(255, r + n));
      raw[o + 1] = Math.max(0, Math.min(255, g + n));
      raw[o + 2] = Math.max(0, Math.min(255, b + n));
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync('public/samples', { recursive: true });
const P = (name, opts) => { writeFileSync(`public/samples/${name}`, renderScene(opts)); console.log(name); };

P('01-sunset-ridge.png', { skyTop: [58, 48, 96], skyBot: [255, 150, 66], sun: [255, 196, 92], sunPos: [0.5, 0.52], seed: 11, ridges: [{ base: 0.66, light: [122, 74, 92], dark: [44, 30, 46] }, { base: 0.8, light: [70, 44, 62], dark: [22, 16, 26] }] });
P('02-alpine-dawn.png', { skyTop: [72, 110, 168], skyBot: [196, 214, 232], sun: [255, 238, 196], sunPos: [0.72, 0.3], seed: 23, ridges: [{ base: 0.55, light: [214, 226, 238], dark: [122, 140, 164] }, { base: 0.72, light: [96, 116, 140], dark: [52, 66, 88] }, { base: 0.86, light: [58, 74, 80], dark: [30, 44, 48] }] });
P('03-green-valley.png', { skyTop: [140, 186, 214], skyBot: [226, 232, 204], sun: [255, 244, 200], sunPos: [0.3, 0.24], seed: 37, ridges: [{ base: 0.5, light: [128, 162, 108], dark: [74, 104, 70] }, { base: 0.7, light: [88, 124, 78], dark: [44, 72, 48] }, { base: 0.88, light: [54, 88, 52], dark: [26, 48, 32] }] });
P('04-lake-mirror.png', { skyTop: [96, 140, 196], skyBot: [210, 224, 238], sun: [255, 240, 200], sunPos: [0.55, 0.34], seed: 41, ridges: [{ base: 0.52, light: [110, 134, 150], dark: [64, 86, 104] }, { base: 0.64, light: [84, 112, 126], dark: [48, 70, 84] }] });
P('05-golden-dunes.png', { skyTop: [120, 96, 150], skyBot: [248, 190, 110], sun: [255, 210, 120], sunPos: [0.42, 0.46], seed: 53, ridges: [{ base: 0.6, light: [216, 160, 102], dark: [150, 100, 62] }, { base: 0.78, light: [170, 116, 74], dark: [104, 66, 44] }] });
// Near-duplicate pair of #2 (same seed, tiny shift) — the duplicate detector should catch one.
P('06-alpine-dawn-burst.png', { skyTop: [72, 110, 168], skyBot: [196, 214, 232], sun: [255, 238, 196], sunPos: [0.72, 0.3], seed: 23, shiftX: 0.004, grain: 9, ridges: [{ base: 0.55, light: [214, 226, 238], dark: [122, 140, 164] }, { base: 0.72, light: [96, 116, 140], dark: [52, 66, 88] }, { base: 0.86, light: [58, 74, 80], dark: [30, 44, 48] }] });
console.log('samples done');
