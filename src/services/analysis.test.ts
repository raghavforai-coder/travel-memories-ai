import { describe, it, expect } from 'vitest';
import { analysePixels, buildAnalysis, hamming, scoreStats } from './analysis';
import { markDuplicates, pickVideoWindow } from './selection';
import { generateCaptions, buildHashtags, formatTripDate } from './caption';
import type { MediaItem, Trip } from '../types';

/** Build a solid-colour RGBA frame. */
function solid(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255; }
  return d;
}

/** Checkerboard = very sharp, high entropy. */
function checker(w: number, h: number, cell: number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const v = ((x / cell | 0) + (y / cell | 0)) % 2 ? 235 : 25;
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  return d;
}

describe('photo scoring', () => {
  it('rates a sharp detailed frame above a flat blurry one', () => {
    const sharp = scoreStats(analysePixels(checker(96, 96, 6), 96, 96));
    const flat = scoreStats(analysePixels(solid(96, 96, 128, 128, 128), 96, 96));
    expect(sharp.score).toBeGreaterThan(flat.score + 15);
    expect(flat.blurry).toBe(true);
  });

  it('flags near-black frames as too dark', () => {
    const s = scoreStats(analysePixels(solid(64, 64, 4, 4, 6), 64, 64));
    expect(s.tooDark).toBe(true);
    expect(s.brightness).toBeLessThan(20);
  });

  it('produces a stable 64-bit hash and detects near-duplicates', () => {
    const a = buildAnalysis(analysePixels(checker(80, 80, 5), 80, 80));
    const b = buildAnalysis(analysePixels(checker(80, 80, 5), 80, 80));
    expect(a.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(hamming(a.hashBits, b.hashBits)).toBe(0);
    const c = buildAnalysis(analysePixels(solid(80, 80, 200, 30, 30), 80, 80));
    expect(hamming(a.hashBits, c.hashBits)).toBeGreaterThan(8);
  });

  it('classifies a warm orange sky as sunset-leaning', () => {
    const d = new Uint8ClampedArray(80 * 80 * 4);
    for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) {
      const i = (y * 80 + x) * 4;
      if (y < 26) { d[i] = 255; d[i + 1] = 140; d[i + 2] = 40; }
      else if (y < 53) { d[i] = 190; d[i + 1] = 80; d[i + 2] = 60; }
      else { d[i] = 70; d[i + 1] = 40; d[i + 2] = 55; }
      d[i + 3] = 255;
    }
    const a = buildAnalysis(analysePixels(d, 80, 80));
    expect(a.sceneScores.sunset ?? 0).toBeGreaterThan(0.4);
  });
});

function fakeMedia(id: string, hashBits: number[], score: number, hue = 30): MediaItem {
  return {
    id, tripId: 't1', kind: 'photo', name: `${id}.jpg`, mime: 'image/jpeg', size: 100,
    blob: new Blob([]), thumb: new Blob([]), width: 100, height: 100, orientation: 'square',
    createdAt: 0,
    analysis: {
      score, sharpness: 100, sharpnessNorm: 0.8, brightness: 120, brightnessNorm: 0.47,
      contrastStd: 40, colorfulness: 30, clippedDark: 0, clippedBright: 0, entropy: 4,
      hash: 'x', hashBits, dominantHue: hue, scene: 'nature', sceneScores: {}, faces: 0,
      blurry: false, tooDark: false, tooBright: false,
    },
  };
}

describe('duplicate detection', () => {
  it('keeps the sharpest of two near-identical frames', () => {
    const bits = Array.from({ length: 64 }, (_, i) => (i % 3 === 0 ? 1 : 0));
    const near = bits.map((b, i) => (i === 5 ? 1 - b : b)); // distance 1
    const map = markDuplicates([fakeMedia('a', bits, 90), fakeMedia('b', near, 55)]);
    expect(map.get('b')).toBe('a');
    expect(map.has('a')).toBe(false);
  });

  it('does not flag a warm sunset as a duplicate of a blue scene with a similar hash (colour gate)', () => {
    const bits = Array.from({ length: 64 }, (_, i) => (i % 3 === 0 ? 1 : 0));
    const near = bits.map((b, i) => (i === 5 ? 1 - b : b));
    const sunset = fakeMedia('sun', bits, 88, 25);
    const blueScene = fakeMedia('blue', near, 80, 210);
    expect(markDuplicates([sunset, blueScene]).size).toBe(0);
    // …but the same-hue burst frame still is a duplicate
    const burst = fakeMedia('burst', near, 79, 28);
    expect(markDuplicates([sunset, burst]).get('burst')).toBe('sun');
  });

  it('does not flag visually different photos', () => {
    const a = Array.from({ length: 64 }, () => 0);
    const b = Array.from({ length: 64 }, () => 1);
    expect(markDuplicates([fakeMedia('a', a, 80), fakeMedia('b', b, 70)]).size).toBe(0);
  });
});

describe('video window picking', () => {
  it('centres the window on the best-scoring stretch', () => {
    const frames = Array.from({ length: 20 }, (_, i) => ({ t: i * 3, score: i >= 10 && i <= 14 ? 95 : 30 }));
    const win = pickVideoWindow(frames, 60, 5);
    expect(win.start).toBeGreaterThan(25);
    expect(win.dur).toBeLessThanOrEqual(5);
  });
});

const trip: Trip = {
  id: 't1', name: 'Goa Getaway', style: 'auto', createdAt: 0, updatedAt: 0,
};

describe('captions (no invented locations/dates)', () => {
  it('never invents a place name when none was provided', () => {
    const caps = generateCaptions(trip, [fakeMedia('a', [], 80)]);
    for (const c of caps) {
      expect(c.caption).not.toMatch(/Goa|Paris|Manali|Bali/i);
    }
    expect(caps.length).toBe(4);
  });

  it('uses the user-entered location label when provided', () => {
    const t2 = { ...trip, locationLabel: 'Goa' };
    const caps = generateCaptions(t2, [fakeMedia('a', [], 80)]);
    expect(caps.some((c) => c.caption.includes('Goa'))).toBe(true);
    expect(buildHashtags(t2, [])).toContain('Goa');
  });

  it('omits the date unless EXIF dates actually exist', () => {
    expect(formatTripDate(trip, [fakeMedia('a', [], 80)])).toBeNull();
    const dated = fakeMedia('b', [], 80);
    dated.takenAt = new Date('2025-03-04T10:00:00').getTime();
    const many = Array.from({ length: 5 }, (_, i) => ({ ...dated, id: `m${i}` }));
    expect(formatTripDate(trip, many)).toContain('2025');
  });
});
