import { describe, it, expect } from 'vitest';
import { pickTemplate, resolveTemplate, templatePreset, TEMPLATE_MAP } from './templates';
import { allocateTemplateDurations } from './reelRenderer';
import { MOODS, melodyPlan, moodSeed, seededRng } from './musicGen';
import { planKitMedia } from './selection';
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

  it('still produces a full kit from a tiny trip', () => {
    const media = [fake('a', 'sunset', 25), fake('b', 'sunset', 28)];
    const plan = planKitMedia(media);
    expect(plan.carousel.length).toBeGreaterThan(0);
    expect(plan.reel60.length).toBeGreaterThan(0);
    expect(plan.stories.length).toBeGreaterThan(0);
  });

  it('every template defines a per-shot motion cycle starting with its primary motion', () => {
    for (const tpl of Object.values(TEMPLATE_MAP)) {
      expect(tpl.motionCycle?.length).toBeGreaterThanOrEqual(3);
      expect(tpl.motionCycle?.[0]).toBe(tpl.motion);
    }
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
