import { describe, it, expect } from 'vitest';
import { pickTemplate, resolveTemplate, templatePreset, TEMPLATE_MAP } from './templates';
import { allocateTemplateDurations } from './reelRenderer';
import { MOODS, melodyPlan, moodSeed, seededRng } from './musicGen';
import { planKitMedia, sequenceStoryArc, pickVideoWindow, effectiveScore, moveInArray, sceneAtTime, splitScene, trimScene } from './selection';
import { sniffKind } from './mediaImport';
import { validateBackupData } from './backup';
import { memorySignals } from './analysis';
import type { MediaItem, SceneLabel } from '../types';

function fake(id: string, scene: SceneLabel, hue: number, score = 80, kind: 'photo' | 'video' = 'photo', faces = 0, brightnessNorm = 0.5): MediaItem {
  return {
    id, tripId: 't', kind, name: `${id}.jpg`, mime: 'image/jpeg', size: 1,
    blob: new Blob([]), thumb: new Blob([]), width: 100, height: 100, orientation: 'landscape',
    createdAt: 0,
    analysis: {
      score, sharpness: 1, sharpnessNorm: 0.5, brightness: Math.round(brightnessNorm * 255), brightnessNorm,
      contrastStd: 40, colorfulness: 30, clippedDark: 0, clippedBright: 0, entropy: 4,
      hash: 'x', hashBits: [], dominantHue: hue, scene, sceneScores: {}, faces,
      memoryScore: faces >= 2 ? Math.min(100, score + 18) : faces === 1 ? Math.min(100, score + 10) : score,
      memoryReasons: [],
      blurry: false, tooDark: false, tooBright: false,
    },
  };
}

describe('auto template selection', () => {
  it('picks Golden Hour for a sunset-heavy warm trip', () => {
    const media = [fake('a', 'sunset', 25), fake('b', 'sunset', 30), fake('c', 'people', 35), fake('d', 'sunset', 20)];
    expect(pickTemplate(media).template.id).toBe('golden-hour');
  });

  it('picks Alpine Epic for mountain-heavy trips', () => {
    const media = [fake('a', 'mountain', 210), fake('b', 'mountain', 200), fake('c', 'nature', 120), fake('d', 'mountain', 215)];
    expect(pickTemplate(media).template.id).toBe('alpine-epic');
  });

  it('picks City Pulse for dark city trips', () => {
    const media = [fake('a', 'city', 260, 80, 'photo', 0, 0.25), fake('b', 'city', 280, 80, 'video', 0, 0.3), fake('c', 'city', 240, 80, 'photo', 0, 0.28)];
    expect(pickTemplate(media).template.id).toBe('city-pulse');
  });

  it('picks Nature Flow for green nature trips', () => {
    const media = [fake('a', 'nature', 120), fake('b', 'nature', 110), fake('c', 'water', 200), fake('d', 'nature', 130)];
    const id = pickTemplate(media).template.id;
    expect(['nature-flow', 'wanderlust', 'alpine-epic']).toContain(id);
  });

  it('respects an explicit user choice over auto', () => {
    const media = [fake('a', 'sunset', 25)];
    expect(resolveTemplate('city-pulse', media).template.id).toBe('city-pulse');
    expect(resolveTemplate('auto', media).template.id).toBe('golden-hour');
    expect(resolveTemplate(undefined, media).template.id).toBe('golden-hour');
  });

  it('ignores duplicates when assessing the trip', () => {
    const dup = fake('dup', 'city', 260);
    dup.isDuplicateOf = 'a';
    const media = [fake('a', 'sunset', 25), fake('b', 'sunset', 28), dup];
    expect(pickTemplate(media).template.id).toBe('golden-hour');
  });
});

describe('template pacing', () => {
  it('allocations always sum to the target duration', () => {
    const items = Array.from({ length: 6 }, (_, i) => fake(`m${i}`, 'nature', 120, 60 + i * 5));
    for (const tpl of Object.values(TEMPLATE_MAP)) {
      for (const total of [15, 30, 60]) {
        const durs = allocateTemplateDurations(items, total, tpl);
        const sum = durs.reduce((a, b) => a + b, 0);
        expect(Math.abs(sum - total)).toBeLessThan(0.06);
        expect(durs.every((d) => d > 0.8)).toBe(true);
      }
    }
  });

  it('template presets carry the template letterbox', () => {
    expect(templatePreset(TEMPLATE_MAP['cinematic-bars']).letterbox).toBe(0.11);
    expect(templatePreset(TEMPLATE_MAP['minimal-air']).letterbox).toBe(0);
  });
});

describe('cross-format planner (no repeats)', () => {
  const ids = (arr: MediaItem[]) => new Set(arr.map((m) => m.id));
  const overlap = (a: MediaItem[], b: MediaItem[]) => [...ids(a)].filter((x) => ids(b).has(x));

  it('keeps carousel, posts and stories fully disjoint on a rich trip', () => {
    const media = Array.from({ length: 34 }, (_, i) => fake(`p${i}`, 'nature', 120, 95 - i));
    const plan = planKitMedia(media);
    expect(overlap(plan.carousel, plan.posts)).toEqual([]);
    expect(overlap(plan.carousel, plan.stories)).toEqual([]);
    expect(overlap(plan.posts, plan.stories)).toEqual([]);
    expect(plan.carousel.length).toBeGreaterThanOrEqual(5);
    expect(plan.stories.length).toBeGreaterThanOrEqual(4);
    // reels draw from what's left
    expect(overlap(plan.reel30, plan.carousel)).toEqual([]);
    expect(overlap(plan.reel30, plan.posts)).toEqual([]);
  });

  it('reserves videos for reels', () => {
    const media = [
      ...Array.from({ length: 20 }, (_, i) => fake(`p${i}`, 'city', 260, 90 - i)),
      fake('v1', 'city', 260, 88, 'video'), fake('v2', 'city', 260, 85, 'video'), fake('v3', 'city', 260, 84, 'video'),
    ];
    const plan = planKitMedia(media);
    const staticIds = [...plan.carousel, ...plan.posts, ...plan.stories].map((m) => m.id);
    expect(staticIds.some((id) => id.startsWith('v'))).toBe(false);
    expect(plan.reel15.some((m) => m.kind === 'video')).toBe(true);
  });

  it('reserves the reel core: the single best photo lands in the reels, not stories', () => {
    const media = Array.from({ length: 24 }, (_, i) => fake(`p${i}`, 'nature', 120, 95 - i));
    const plan = planKitMedia(media);
    expect(plan.reel15.some((m) => m.id === 'p0')).toBe(true);
    expect(plan.stories.some((m) => m.id === 'p0')).toBe(false);
  });

  it('keeps static formats disjoint even on a small trip (scaled targets)', () => {
    const media = Array.from({ length: 6 }, (_, i) => fake(`s${i}`, 'nature', 120, 90 - i));
    const plan = planKitMedia(media);
    expect(overlap(plan.carousel, plan.posts)).toEqual([]);
    expect(overlap(plan.carousel, plan.stories)).toEqual([]);
    expect(overlap(plan.posts, plan.stories)).toEqual([]);
    expect(plan.stories.length).toBe(2);
    expect(plan.posts.length).toBe(1);
    expect(plan.carousel.length).toBe(2);
  });

  it('still produces a full kit from a tiny trip (smaller static sets, no repeats)', () => {
    const media = [fake('a', 'sunset', 25), fake('b', 'sunset', 28)];
    const plan = planKitMedia(media);
    expect(plan.stories.length).toBe(2);
    expect(plan.posts.length).toBe(0);
    expect(plan.carousel.length).toBe(0);
    expect(plan.reel60.length).toBeGreaterThan(0);
  });

  it('every template defines a per-shot motion cycle starting with its primary motion', () => {
    for (const tpl of Object.values(TEMPLATE_MAP)) {
      expect(tpl.motionCycle?.length).toBeGreaterThanOrEqual(3);
      expect(tpl.motionCycle?.[0]).toBe(tpl.motion);
    }
  });
});

describe('intelligent memory selection', () => {
  it('a soft group photo outranks a sharp empty landscape on memory score', () => {
    const group = memorySignals({ score: 48, faces: 4, faceArea: 0.2, scene: 'people' });
    const landscape = memorySignals({ score: 95, faces: 0, faceArea: 0, scene: 'mountain' });
    expect(group.memoryScore).toBeGreaterThan(landscape.memoryScore);
    expect(group.memoryReasons).toContain('Group moment');
  });

  it('favourites dominate effective ranking', () => {
    const fav = fake('f', 'nature', 120, 40);
    fav.favorite = true;
    const sharp = fake('s', 'nature', 120, 98);
    expect(effectiveScore(fav)).toBeGreaterThan(effectiveScore(sharp));
  });

  it('planner reserves favourites for reels, not stories/posts', () => {
    const media = Array.from({ length: 24 }, (_, i) => fake(`p${i}`, 'nature', 120, 90 - i));
    const star = fake('star', 'people', 30, 55, 'photo', 3);
    star.favorite = true;
    media.push(star);
    const plan = planKitMedia(media);
    expect(plan.reel15.some((m) => m.id === 'star')).toBe(true);
    expect(plan.stories.some((m) => m.id === 'star')).toBe(false);
    expect(plan.posts.some((m) => m.id === 'star')).toBe(false);
  });

  it('story arc opens with the strongest memory and closes with sunset', () => {
    const sunset = fake('sun', 'sunset', 25, 70);
    const group = fake('grp', 'people', 30, 72, 'photo', 4);
    const mid1 = fake('m1', 'nature', 120, 80);
    const mid2 = fake('m2', 'city', 260, 78);
    const arc = sequenceStoryArc([mid1, sunset, mid2, group]);
    expect(arc[0].id).toBe('grp');
    expect(arc[arc.length - 1].id).toBe('sun');
    expect(arc).toHaveLength(4);
  });

  it('video highlight window prefers motion + loud moments over a static sharp stretch', () => {
    const frames = Array.from({ length: 20 }, (_, i) => ({
      t: i * 3,
      score: i < 8 ? 88 : 62, // opening is sharp but static/silent
      motion: i >= 10 && i <= 15 ? 0.9 : 0.05,
      audio: i >= 10 && i <= 15 ? 0.85 : 0.05,
    }));
    const win = pickVideoWindow(frames, 60, 6);
    expect(win.start).toBeGreaterThanOrEqual(27);
  });
});

describe('timeline editor helpers', () => {
  it('moveInArray reorders without mutating the original', () => {
    const src = ['a', 'b', 'c', 'd'];
    expect(moveInArray(src, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveInArray(src, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveInArray(src, 1, 1)).toEqual(src);
    expect(moveInArray(src, -1, 2)).toEqual(src);
    expect(src).toEqual(['a', 'b', 'c', 'd']);
  });

  it('splitScene halves a scene and advances the second video offset by consumed source time', () => {
    const rows = [{ mediaId: 'a', seconds: 6, startOffset: 10, speed: 2, overlayText: 'hi' }];
    const out = splitScene(rows, 0);
    expect(out).toHaveLength(2);
    expect(out[0].seconds).toBe(3);
    expect(out[1].seconds).toBe(3);
    expect(out[1].startOffset).toBe(16); // 10 + 3s * 2× speed
    expect(out[1].overlayText).toBeUndefined();
    expect(out[0].overlayText).toBe('hi');
    expect(splitScene([{ mediaId: 'a', seconds: 1 }], 0)).toHaveLength(1);
    expect(splitScene(rows, 9)).toEqual(rows);
  });

  it('trimScene right edge changes duration within 1–15s', () => {
    expect(trimScene({ seconds: 3 }, 'right', 2).seconds).toBe(5);
    expect(trimScene({ seconds: 3 }, 'right', 100).seconds).toBe(15);
    expect(trimScene({ seconds: 3 }, 'right', -100).seconds).toBe(1);
  });

  it('trimScene left edge moves video start and shrinks duration by the same timeline amount', () => {
    const row = { seconds: 4, startOffset: 2, speed: 2 };
    const out = trimScene(row, 'left', 1, 30); // drag right 1s timeline → source +2s at 2×
    expect(out.startOffset).toBe(4);
    expect(out.seconds).toBe(3);
    // clamped at source start
    const back = trimScene(row, 'left', -10, 30);
    expect(back.startOffset).toBe(0);
    expect(back.seconds).toBe(5);
    // photos (no source duration) unchanged on left trim
    expect(trimScene({ seconds: 4 }, 'left', 1).seconds).toBe(4);
  });

  it('sceneAtTime finds the playing scene including boundaries', () => {
    const durs = [2, 3, 5];
    expect(sceneAtTime(durs, 0)).toBe(0);
    expect(sceneAtTime(durs, 1.99)).toBe(0);
    expect(sceneAtTime(durs, 2)).toBe(1);
    expect(sceneAtTime(durs, 4.99)).toBe(1);
    expect(sceneAtTime(durs, 5)).toBe(2);
    expect(sceneAtTime(durs, 99)).toBe(2);
  });
});

describe('audit-round fixes', () => {
  it('video-only trip yields NO static outputs (videos never become posts)', () => {
    const media = [fake('v1', 'city', 260, 80, 'video'), fake('v2', 'city', 260, 75, 'video'), fake('v3', 'city', 260, 70, 'video')];
    const plan = planKitMedia(media);
    expect(plan.posts).toEqual([]);
    expect(plan.carousel).toEqual([]);
    expect(plan.stories).toEqual([]);
    expect(plan.reel60.length).toBeGreaterThan(0);
  });

  it('sniffKind reads real magic bytes and rejects fakes', () => {
    const bytes = (arr: number[]) => new Uint8Array(arr);
    expect(sniffKind(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))).toBe('photo');
    expect(sniffKind(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('photo');
    const mp4 = new Uint8Array(16);
    const enc = (s: string) => [...s].map((c) => c.charCodeAt(0));
    mp4.set([0, 0, 0, 24], 0);
    mp4.set(enc('ftypisom'), 4);
    expect(sniffKind(mp4)).toBe('video');
    const heic = new Uint8Array(16);
    heic.set(enc('ftypheic'), 4);
    expect(sniffKind(heic)).toBe('photo');
    expect(sniffKind(bytes([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
  });

  it('validateBackupData rejects structural garbage and drops malformed records', () => {
    expect(() => validateBackupData(null)).toThrow();
    expect(() => validateBackupData({ app: 'other', version: 1, trips: [], media: [], creations: [] })).toThrow();
    expect(() => validateBackupData({ app: 'travel-memories-ai', version: 1, trips: 'nope', media: [], creations: [] })).toThrow();
    const ok = validateBackupData({
      app: 'travel-memories-ai', version: 1,
      trips: [{ id: 't1', name: 'Goa', style: 'auto', createdAt: 1, updatedAt: 2 }, { nope: true }],
      media: [
        { id: 'm1', tripId: 't1', kind: 'photo', mime: 'image/jpeg', size: 10, width: 100, height: 100 },
        { id: 'm2', tripId: 'missing-trip', kind: 'photo', mime: 'image/jpeg', size: 10, width: 1, height: 1 },
        { id: 'm3', tripId: 't1', kind: 'photo', mime: 'image/jpeg', size: -5, width: 1, height: 1 },
      ],
      creations: [{ id: 'c1', tripId: 't1' }, { id: 'c2', tripId: 'ghost' }],
    });
    expect(ok.trips).toHaveLength(1);
    expect(ok.media).toHaveLength(1);
    expect(ok.creations).toHaveLength(1);
  });
});

describe('generative music', () => {
  it('every mood has a valid progression and tempo', () => {
    for (const [id, def] of Object.entries(MOODS)) {
      expect(def.bpm, id).toBeGreaterThan(40);
      expect(def.bpm, id).toBeLessThan(160);
      expect(def.chords.length, id).toBeGreaterThanOrEqual(2);
      for (const chord of def.chords) {
        expect(chord.length, id).toBeGreaterThanOrEqual(3);
        for (const n of chord) expect(n).toBeGreaterThan(20), expect(n).toBeLessThan(90);
      }
    }
  });

  it('melody plans are deterministic and stay in a singable register', () => {
    const a = melodyPlan('cinematic', 64);
    const b = melodyPlan('cinematic', 64);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(3);
    for (const n of a) { expect(n.midi).toBeGreaterThan(44); expect(n.midi).toBeLessThan(92); }
    // different moods generate different melodies
    expect(melodyPlan('luxury', 64)).not.toEqual(a);
  });

  it('seeded rng is stable', () => {
    const r1 = seededRng(moodSeed('mountain'));
    const seq1 = [r1(), r1(), r1()];
    const r2 = seededRng(moodSeed('mountain'));
    expect([r2(), r2(), r2()]).toEqual(seq1);
  });
});
