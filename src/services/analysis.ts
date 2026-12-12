import type { MediaAnalysis, SceneLabel } from '../types';

/**
 * Pure deterministic computer-vision metrics on a downscaled RGBA buffer.
 * Kept DOM-free so it is fully unit-testable.
 */

export interface FrameStats {
  brightness: number;
  contrastStd: number;
  sharpness: number; // Laplacian variance
  colorfulness: number;
  clippedDark: number;
  clippedBright: number;
  entropy: number;
  dominantHue: number;
  /** average hue in top third / bottom third (-1 if achromatic) */
  topHue: number;
  bottomHue: number;
  greenShare: number;
  blueShare: number;
  warmShare: number;
  skinShare: number;
  gray: number[]; // luminance grid
  gw: number;
  gh: number;
}

function rgbToHue(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return -1;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

export function analysePixels(data: Uint8ClampedArray, w: number, h: number): FrameStats {
  const n = w * h;
  const gray = new Array<number>(n);
  let sum = 0, sumSq = 0;
  let clippedDark = 0, clippedBright = 0;
  let rSum = 0, gSum = 0, bSum = 0;
  let rgMean = 0, ybMean = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    gray[i] = lum;
    sum += lum; sumSq += lum * lum;
    if (lum <= 6) clippedDark++;
    if (lum >= 249) clippedBright++;
    rSum += r; gSum += g; bSum += b;
    rgMean += r - g;
    ybMean += 0.5 * (r + g) - b;
  }
  const mean = sum / Math.max(1, n);
  const contrastStd = Math.sqrt(Math.max(0, sumSq / Math.max(1, n) - mean * mean));
  rgMean /= Math.max(1, n); ybMean /= Math.max(1, n);
  // Hasler–Süsstrunk colourfulness (second pass for variance)
  let rgVar = 0, ybVar = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const rg = r - g, yb = 0.5 * (r + g) - b;
    rgVar += (rg - rgMean) * (rg - rgMean);
    ybVar += (yb - ybMean) * (yb - ybMean);
  }
  const colorfulness = Math.sqrt(rgVar / Math.max(1, n)) * 0.5 + Math.sqrt(ybVar / Math.max(1, n)) * 0.5 || 0;
  const colourMetric = 0.3 * Math.sqrt(rgMean * rgMean + ybMean * ybMean) + colorfulness;

  // Laplacian variance (interior pixels)
  let lapSum = 0, lapSq = 0, lapN = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const lap = 4 * gray[idx] - gray[idx - 1] - gray[idx + 1] - gray[idx - w] - gray[idx + w];
      lapSum += lap; lapSq += lap * lap; lapN++;
    }
  }
  const lapMean = lapN ? lapSum / lapN : 0;
  const sharpness = lapN ? Math.max(0, lapSq / lapN - lapMean * lapMean) : 0;

  // histogram entropy
  const hist = new Float64Array(32);
  for (let i = 0; i < n; i++) hist[Math.min(31, (gray[i] / 8) | 0)]++;
  let entropy = 0;
  for (let k = 0; k < 32; k++) {
    const p = hist[k] / Math.max(1, n);
    if (p > 0) entropy -= p * Math.log2(p);
  }

  // colour shares + hue zones (sampled)
  let hueSum = 0, hueN = 0, green = 0, blue = 0, warm = 0, skin = 0, sampled = 0;
  let topHueSum = 0, topHueN = 0, botHueSum = 0, botHueN = 0;
  const step = Math.max(1, Math.floor(n / 20000));
  for (let i = 0; i < n; i += step) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    sampled++;
    if (sat > 0.18 && max > 40) {
      const hue = rgbToHue(r, g, b);
      // circular mean via unit vectors
      const rad = (hue * Math.PI) / 180;
      hueSum += Math.cos(rad); hueN += Math.cos(rad) ? 1 : 1;
      const y = Math.floor(i / w);
      if (y < h / 3) { topHueSum += rad; topHueN++; } else if (y > (2 * h) / 3) { botHueSum += rad; botHueN++; }
      if (hue >= 70 && hue <= 170) green++;
      if (hue >= 185 && hue <= 260) blue++;
      if (hue < 70 || hue > 330) warm++;
    }
    // Skin approximation in RGB with tight channel-gap bounds so sand,
    // wood and sunset skies (large green/blue gaps) don't count as skin.
    if (r > 95 && g > 40 && b > 20 && r > g && g > b && r - g >= 8 && r - g <= 55 && g - b >= 3 && g - b <= 45 && r - b >= 15 && r - b <= 90 && max - min > 15) skin++;
  }
  const circMean = (s: number, c: number) => {
    const a = Math.atan2(s, c) * (180 / Math.PI);
    return a < 0 ? a + 360 : a;
  };
  // recompute properly with sin components
  let sinSum = 0, cosSum = 0, topSin = 0, topCos = 0, botSin = 0, botCos = 0;
  for (let i = 0; i < n; i += step) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    if (sat > 0.18 && max > 40) {
      const rad = (rgbToHue(r, g, b) * Math.PI) / 180;
      sinSum += Math.sin(rad); cosSum += Math.cos(rad);
      const y = Math.floor(i / w);
      if (y < h / 3) { topSin += Math.sin(rad); topCos += Math.cos(rad); }
      else if (y > (2 * h) / 3) { botSin += Math.sin(rad); botCos += Math.cos(rad); }
    }
  }
  const dominantHue = hueN > 0 && (cosSum || sinSum) ? circMean(sinSum, cosSum) : -1;
  const topHue = topHueN > 0 ? circMean(topSin, topCos) : -1;
  const bottomHue = botHueN > 0 ? circMean(botSin, botCos) : -1;
  const s = Math.max(1, sampled);
  void rSum; void gSum; void bSum;

  return {
    brightness: mean,
    contrastStd,
    sharpness,
    colorfulness: colourMetric,
    clippedDark: clippedDark / Math.max(1, n),
    clippedBright: clippedBright / Math.max(1, n),
    entropy,
    dominantHue: Math.round(dominantHue),
    topHue: Math.round(topHue),
    bottomHue: Math.round(bottomHue),
    greenShare: green / s,
    blueShare: blue / s,
    warmShare: warm / s,
    skinShare: skin / s,
    gray, gw: w, gh: h,
  };
}

/** 64-bit average hash from a luminance grid. */
export function averageHash(gray: number[], w: number, h: number): { hex: string; bits: number[] } {
  const S = 8;
  let sum = 0;
  const cells: number[] = new Array(S * S).fill(0);
  const counts: number[] = new Array(S * S).fill(0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cx = Math.min(S - 1, Math.floor((x / w) * S));
      const cy = Math.min(S - 1, Math.floor((y / h) * S));
      cells[cy * S + cx] += gray[y * w + x];
      counts[cy * S + cx]++;
      sum += gray[y * w + x];
    }
  }
  const mean = sum / Math.max(1, w * h);
  const bits: number[] = cells.map((c, i) => ((counts[i] ? c / counts[i] : 0) > mean ? 1 : 0));
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    const nib = bits.slice(i, i + 4).reduce((acc, b, j) => acc + (b << (3 - j)), 0);
    hex += nib.toString(16);
  }
  return { hex, bits };
}

export function hamming(a: number[], b: number[]): number {
  let d = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) d++;
  return d;
}

/**
 * Memory-importance signals: people and meaningful moments outweigh pure
 * technical quality. A slightly soft photo of friends should outrank a
 * sharp empty landscape. Pure & unit-tested.
 */
export function memorySignals(args: {
  score: number; faces: number; faceArea: number; scene: SceneLabel;
}): { memoryScore: number; memoryReasons: string[] } {
  const reasons: string[] = [];
  // Forgive technical blur when people are present — moments > sharpness.
  const qualityPart = args.faces > 0 ? Math.max(args.score, 58) : args.score;
  let memory = qualityPart * 0.55;
  if (args.faces >= 2) { memory += 24; reasons.push('Group moment'); }
  else if (args.faces === 1) { memory += 15; reasons.push('Person in frame'); }
  if (args.faces > 0 && args.faceArea > 0.09) { memory += 7; reasons.push('Close-up portrait'); }
  if (args.faces === 0 && args.scene === 'people') { memory += 6; reasons.push('Likely people moment'); }
  if (args.scene === 'sunset') { memory += 6; reasons.push('Golden-hour light'); }
  if (args.scene === 'indoor' && args.faces > 0) { memory += 4; reasons.push('Cosy gathering'); }
  return { memoryScore: Math.round(clamp(memory, 0, 100)), memoryReasons: reasons };
}

/** Normalise raw stats into quality sub-scores (all pure & testable). */
export function scoreStats(s: FrameStats, faces = 0, faceArea = 0): Omit<MediaAnalysis, 'hash' | 'hashBits' | 'scene' | 'sceneScores'> & { scene: SceneLabel; sceneScores: Partial<Record<SceneLabel, number>> } {
  const sharpnessNorm = clamp01(Math.log1p(s.sharpness) / Math.log1p(900));
  const brightnessNorm = s.brightness / 255;
  // Plateau exposure: anything in 0.24–0.66 is fully acceptable — dark
  // cinematic frames and bright airy frames are legitimate creative choices,
  // only true crush/blow-out territory is penalised.
  const exposurePenalty = brightnessNorm < 0.24
    ? (0.24 - brightnessNorm) / 0.24
    : brightnessNorm > 0.66
      ? (brightnessNorm - 0.66) / 0.34
      : 0;
  const clipPenalty = Math.min(1, (s.clippedDark + s.clippedBright) * 2.2);
  const colourNorm = clamp01(s.colorfulness / 55);
  const contrastNorm = clamp01(s.contrastStd / 62);
  const entropyNorm = clamp01(s.entropy / 4.6);

  let score =
    sharpnessNorm * 34 +
    (1 - exposurePenalty) * 16 +
    (1 - clipPenalty) * 14 +
    colourNorm * 12 +
    contrastNorm * 12 +
    entropyNorm * 12;
  if (faces > 0) score += 4;
  score = Math.round(clamp(score, 0, 100));

  const { scene, sceneScores } = classifyScene(s, faces);
  return {
    score,
    sharpness: Math.round(s.sharpness),
    sharpnessNorm: round3(sharpnessNorm),
    brightness: Math.round(s.brightness),
    brightnessNorm: round3(brightnessNorm),
    contrastStd: Math.round(s.contrastStd),
    colorfulness: Math.round(s.colorfulness),
    clippedDark: round3(s.clippedDark),
    clippedBright: round3(s.clippedBright),
    entropy: round3(s.entropy),
    dominantHue: s.dominantHue,
    faces,
    faceArea: round3(faceArea),
    blurry: sharpnessNorm < 0.32,
    tooDark: brightnessNorm < 0.16,
    tooBright: brightnessNorm > 0.88 || s.clippedBright > 0.28,
    scene, sceneScores,
  };
}

export function classifyScene(s: FrameStats, faces: number): { scene: SceneLabel; sceneScores: Partial<Record<SceneLabel, number>> } {
  const scores: Partial<Record<SceneLabel, number>> = {};
  const sunsetHue = s.topHue >= 0 && (s.topHue < 55 || s.topHue > 320);
  const warmAll = s.warmShare > 0.22;
  scores.sunset = (sunsetHue ? 0.45 : 0) + (warmAll ? 0.3 : 0) + (s.brightness / 255 > 0.25 && s.brightness / 255 < 0.6 ? 0.25 : 0);
  scores.water = s.blueShare > 0.3 ? 0.7 : s.blueShare * 1.6;
  if (s.topHue >= 185 && s.topHue <= 260 && s.blueShare > 0.18) scores.water = Math.max(scores.water ?? 0, 0.65);
  scores.nature = s.greenShare * 1.9;
  scores.mountain = (s.topHue >= 0 && s.blueShare > 0.22 ? 0.5 : 0) + (s.greenShare > 0.15 ? 0.3 : 0) + s.contrastStd / 255;
  scores.people = faces > 0 ? 0.85 : clamp01(s.skinShare * 9);
  scores.city = clamp01(1 - s.greenShare * 2.4 - s.blueShare * 1.2) * clamp01(s.contrastStd / 70) * (s.dominantHue === -1 ? 0.5 : 0.75);
  scores.road = clamp01(s.contrastStd / 80) * (s.greenShare > 0.25 ? 0.6 : 0.35);
  scores.indoor = clamp01(0.5 - Math.abs(s.brightness / 255 - 0.35)) * (s.greenShare < 0.06 && s.blueShare < 0.06 ? 0.7 : 0.3);
  const sorted = Object.entries(scores).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
  const top = sorted[0];
  const scene: SceneLabel = top && (top[1] ?? 0) > 0.42 ? (top[0] as SceneLabel) : 'unknown';
  return { scene, sceneScores: roundScores(scores) };
}

export function buildAnalysis(s: FrameStats, faces = 0, faceArea = 0): MediaAnalysis {
  const { hex, bits } = averageHash(s.gray, s.gw, s.gh);
  const scored = scoreStats(s, faces, faceArea);
  const mem = memorySignals({ score: scored.score, faces, faceArea, scene: scored.scene });
  return { ...scored, hash: hex, hashBits: bits, memoryScore: mem.memoryScore, memoryReasons: mem.memoryReasons };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number) => clamp(v, 0, 1);
const round3 = (v: number) => Math.round(v * 1000) / 1000;
function roundScores(o: Partial<Record<SceneLabel, number>>): Partial<Record<SceneLabel, number>> {
  const out: Partial<Record<SceneLabel, number>> = {};
  for (const k of Object.keys(o) as SceneLabel[]) out[k] = round3(clamp01(o[k] ?? 0));
  return out;
}
