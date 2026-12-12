import type { MediaItem, MusicMoodId, SceneLabel, StylePreset, StylePresetId } from '../types';
import { STYLE_PRESETS } from './grade';

/**
 * Reel templates — complete motion-design systems, not just filters.
 * Each template defines: camera motion per shot, transition grammar,
 * title typography, colour grade, pacing, letterbox behaviour, film grain,
 * light leaks, generative-music mood and tempo.
 */
export type MotionId = 'kenburns' | 'parallax' | 'pan' | 'pushin' | 'float' | 'punch';
export type TransitionId = 'crossfade' | 'dip' | 'flash' | 'slide' | 'blur';
export type TitleStyleId = 'serif' | 'bold' | 'minimal' | 'film';

export interface ReelTemplate {
  id: string;
  name: string;
  tagline: string;
  bestFor: string;
  grade: Exclude<StylePresetId, 'auto'>;
  gradeOverrides?: Partial<StylePreset>;
  motion: MotionId;
  /** per-shot motion rotation — professional edits vary the camera move shot-to-shot */
  motionCycle?: MotionId[];
  motionLabel: string;
  transition: TransitionId;
  transitionDur: number; // seconds
  titleStyle: TitleStyleId;
  musicMood: MusicMoodId;
  bpm: number;
  beatSync: boolean; // cut on the beat
  minShot: number; // seconds
  maxShot: number;
  letterbox: number; // 0–1 (fraction advanced) — overrides grade
  letterboxAnim: boolean;
  grain: number; // 0–1 film grain amount
  lightLeak: boolean;
  /** picker preview gradient */
  colors: [string, string, string];
  /** auto-picker scene affinities */
  sceneWeights: Partial<Record<SceneLabel, number>>;
}

export const REEL_TEMPLATES: ReelTemplate[] = [
  {
    id: 'golden-hour',
    name: 'Golden Hour',
    tagline: 'Slow, glowing, romantic — sunset light done justice',
    bestFor: 'Sunsets · couples · warm evenings',
    grade: 'luxury',
    motion: 'kenburns',
    motionLabel: 'Slow cinematic drift',
    transition: 'crossfade',
    transitionDur: 0.9,
    titleStyle: 'serif',
    musicMood: 'luxury',
    bpm: 72,
    beatSync: false,
    minShot: 3.5,
    maxShot: 7,
    letterbox: 0.04,
    letterboxAnim: false,
    grain: 0,
    lightLeak: true,
    colors: ['#7c2d12', '#ea580c', '#fbbf24'],
    sceneWeights: { sunset: 3.2, people: 1.4, water: 1.0, city: 0.6 },
  },
  {
    id: 'alpine-epic',
    name: 'Alpine Epic',
    tagline: 'Sweeping pans across big landscapes',
    bestFor: 'Mountains · valleys · road trips',
    grade: 'mountain',
    motion: 'pan',
    motionLabel: 'Sweeping landscape pans',
    transition: 'dip',
    transitionDur: 0.7,
    titleStyle: 'bold',
    musicMood: 'mountain',
    bpm: 96,
    beatSync: false,
    minShot: 3,
    maxShot: 6,
    letterbox: 0.06,
    letterboxAnim: true,
    grain: 0,
    lightLeak: false,
    colors: ['#0c4a6e', '#0284c7', '#bae6fd'],
    sceneWeights: { mountain: 3.4, nature: 1.6, landscape: 1.2, road: 1.0 } as Partial<Record<SceneLabel, number>>,
  },
  {
    id: 'wanderlust',
    name: 'Wanderlust',
    tagline: 'Depth and movement — cuts land on the beat',
    bestFor: 'Mixed trips · video-heavy journeys',
    grade: 'editorial',
    motion: 'parallax',
    motionLabel: 'Parallax depth drift',
    transition: 'flash',
    transitionDur: 0.5,
    titleStyle: 'bold',
    musicMood: 'editorial',
    bpm: 104,
    beatSync: true,
    minShot: 2,
    maxShot: 4.5,
    letterbox: 0.03,
    letterboxAnim: false,
    grain: 0,
    lightLeak: false,
    colors: ['#065f46', '#10b981', '#a7f3d0'],
    sceneWeights: { nature: 1.6, city: 1.4, road: 1.8, people: 1.0, mountain: 1.2, water: 1.0 },
  },
  {
    id: 'film-memories',
    name: 'Film Memories',
    tagline: 'Shot-on-film nostalgia with gentle grain',
    bestFor: 'Family · friends · golden nostalgia',
    grade: 'nostalgic',
    motion: 'pushin',
    motionLabel: 'Slow push-in reveals',
    transition: 'blur',
    transitionDur: 0.85,
    titleStyle: 'film',
    musicMood: 'nostalgic',
    bpm: 68,
    beatSync: false,
    minShot: 3.5,
    maxShot: 7,
    letterbox: 0.07,
    letterboxAnim: false,
    grain: 0.9,
    lightLeak: true,
    colors: ['#92400e', '#b45309', '#fde68a'],
    sceneWeights: { people: 2.8, indoor: 1.8, sunset: 1.2, nature: 0.8 },
  },
  {
    id: 'minimal-air',
    name: 'Minimal Air',
    tagline: 'Calm, airy, expensive — lots of breathing room',
    bestFor: 'Beaches · lakes · bright airy days',
    grade: 'minimal',
    motion: 'float',
    motionLabel: 'Floating slow motion',
    transition: 'crossfade',
    transitionDur: 1.1,
    titleStyle: 'minimal',
    musicMood: 'minimal',
    bpm: 60,
    beatSync: false,
    minShot: 4.5,
    maxShot: 9,
    letterbox: 0,
    letterboxAnim: false,
    grain: 0,
    lightLeak: true,
    colors: ['#92400e', '#d6d3d1', '#faf7f2'],
    sceneWeights: { water: 3.0, nature: 1.2, sunset: 0.8 },
  },
  {
    id: 'city-pulse',
    name: 'City Pulse',
    tagline: 'Fast beat cuts, punch zooms, bold type',
    bestFor: 'Cities · night lights · energetic trips',
    grade: 'editorial',
    gradeOverrides: { contrast: 118, saturate: 118 },
    motion: 'punch',
    motionLabel: 'Beat-punch zooms',
    transition: 'slide',
    transitionDur: 0.4,
    titleStyle: 'bold',
    musicMood: 'editorial',
    bpm: 118,
    beatSync: true,
    minShot: 1.6,
    maxShot: 3.2,
    letterbox: 0.05,
    letterboxAnim: true,
    grain: 0,
    lightLeak: false,
    colors: ['#111827', '#7c3aed', '#f59e0b'],
    sceneWeights: { city: 3.4, indoor: 1.0, people: 0.8 },
  },
  {
    id: 'cinematic-bars',
    name: 'Cinematic Bars',
    tagline: 'Letterbox dolly — pure movie-trailer energy',
    bestFor: 'Dramatic light · strong contrast shots',
    grade: 'cinematic',
    motion: 'pushin',
    motionLabel: 'Dolly push-in',
    transition: 'dip',
    transitionDur: 0.75,
    titleStyle: 'serif',
    musicMood: 'cinematic',
    bpm: 76,
    beatSync: false,
    minShot: 3.5,
    maxShot: 7,
    letterbox: 0.11,
    letterboxAnim: true,
    grain: 0.25,
    lightLeak: false,
    colors: ['#111827', '#0f766e', '#f59e0b'],
    sceneWeights: { mountain: 1.4, sunset: 1.6, city: 1.2, nature: 1.0 },
  },
  {
    id: 'nature-flow',
    name: 'Nature Flow',
    tagline: 'True-colour depth drift through green worlds',
    bestFor: 'Forests · waterfalls · wildlife · valleys',
    grade: 'natural',
    motion: 'parallax',
    motionLabel: 'Parallax depth drift',
    transition: 'crossfade',
    transitionDur: 0.8,
    titleStyle: 'minimal',
    musicMood: 'natural',
    bpm: 82,
    beatSync: false,
    minShot: 3.5,
    maxShot: 7,
    letterbox: 0,
    letterboxAnim: false,
    grain: 0,
    lightLeak: false,
    colors: ['#14532d', '#22c55e', '#bbf7d0'],
    sceneWeights: { nature: 3.2, water: 1.6, mountain: 1.2 },
  },
];

export const TEMPLATE_MAP: Record<string, ReelTemplate> = Object.fromEntries(
  REEL_TEMPLATES.map((t) => [t.id, t]),
);

/** Shot-by-shot camera choreography per template (primary motion first). */
const MOTION_CYCLES: Record<string, MotionId[]> = {
  'golden-hour': ['kenburns', 'float', 'kenburns', 'pushin'],
  'alpine-epic': ['pan', 'parallax', 'pan', 'pushin'],
  wanderlust: ['parallax', 'punch', 'parallax', 'pan'],
  'film-memories': ['pushin', 'kenburns', 'float', 'pushin'],
  'minimal-air': ['float', 'kenburns', 'float'],
  'city-pulse': ['punch', 'pan', 'punch', 'parallax'],
  'cinematic-bars': ['pushin', 'kenburns', 'pushin', 'pan'],
  'nature-flow': ['parallax', 'pan', 'parallax', 'kenburns'],
};
for (const t of REEL_TEMPLATES) t.motionCycle = MOTION_CYCLES[t.id] ?? [t.motion];

export function templateById(id?: string | null): ReelTemplate {
  return (id && TEMPLATE_MAP[id]) || REEL_TEMPLATES[0];
}

export function templatePreset(tpl: ReelTemplate): StylePreset {
  return { ...STYLE_PRESETS[tpl.grade], ...(tpl.gradeOverrides ?? {}), letterbox: tpl.letterbox };
}

export interface TemplatePick {
  template: ReelTemplate;
  reason: string;
  scores: { id: string; score: number }[];
}

/**
 * Auto-select the best template for a trip from on-device analysis:
 * scene shares of the strongest shots, colour warmth, brightness, and
 * video share. Returns a human-readable reason (shown in the UI).
 */
export function pickTemplate(media: MediaItem[]): TemplatePick {
  const usable = media.filter((m) => m.analysis && !m.isDuplicateOf);
  if (!usable.length) {
    return { template: REEL_TEMPLATES[0], reason: 'A beautiful default — add media and I’ll tailor the template to your trip.', scores: [] };
  }
  const scenes = new Map<string, number>();
  let warmSum = 0, warmN = 0, brightSum = 0, videos = 0, faces = 0;
  const sorted = [...usable].sort((a, b) => (b.analysis!.score - a.analysis!.score)).slice(0, 20);
  for (const m of sorted) {
    const a = m.analysis!;
    scenes.set(a.scene, (scenes.get(a.scene) ?? 0) + 1);
    if (a.dominantHue >= 0) {
      const warm = a.dominantHue < 70 || a.dominantHue > 320 ? 1 : a.dominantHue < 165 ? 0.35 : 0;
      warmSum += warm; warmN++;
    }
    brightSum += a.brightnessNorm;
    if (m.kind === 'video') videos++;
    if (a.faces > 0) faces++;
  }
  const n = Math.max(1, sorted.length);
  const share = (s: string) => (scenes.get(s) ?? 0) / n;
  const warmth = warmN ? warmSum / warmN : 0.4;
  const avgBright = brightSum / n;
  const videoShare = videos / n;
  const faceShare = faces / n;

  const scored = REEL_TEMPLATES.map((tpl) => {
    let score = 0;
    for (const [scene, w] of Object.entries(tpl.sceneWeights)) {
      score += (w ?? 0) * share(scene) * 10;
    }
    // contextual bonuses
    if (tpl.id === 'golden-hour' && warmth > 0.6) score += 14 * warmth;
    if (tpl.id === 'minimal-air' && avgBright > 0.55) score += 12;
    if (tpl.id === 'city-pulse' && avgBright < 0.38) score += 8;
    if ((tpl.id === 'wanderlust' || tpl.id === 'city-pulse') && videoShare > 0.3) score += 10 * videoShare;
    if (tpl.id === 'film-memories' && faceShare > 0.3) score += 11 * faceShare;
    if (tpl.id === 'cinematic-bars' && warmth > 0.45 && share('mountain') + share('sunset') > 0.35) score += 7;
    if (tpl.id === 'nature-flow' && share('nature') > 0.3) score += 8;
    return { id: tpl.id, score: Math.round(score * 10) / 10, tpl };
  }).sort((a, b) => b.score - a.score);

  const best = scored[0].tpl;
  const topScenes = [...scenes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)
    .map(([s, c]) => `${Math.round((c / n) * 100)}% ${s}`).join(' + ');
  const reasonParts = [
    topScenes ? `Your strongest shots are ${topScenes}` : '',
    warmth > 0.62 ? 'with warm golden tones' : warmth < 0.3 ? 'with cool, fresh tones' : '',
    videoShare > 0.3 ? 'and plenty of motion' : '',
    faceShare > 0.3 ? 'featuring people front and centre' : '',
  ].filter(Boolean);
  const reason = `${reasonParts.join(' ')} — “${best.name}” (${best.motionLabel.toLowerCase()}, ${best.musicMood} soundtrack) fits best.`;
  return { template: best, reason, scores: scored.map(({ id, score }) => ({ id, score })) };
}

export function resolveTemplate(tripTemplateId: string | undefined, media: MediaItem[]): TemplatePick {
  if (tripTemplateId && tripTemplateId !== 'auto' && TEMPLATE_MAP[tripTemplateId]) {
    const tpl = TEMPLATE_MAP[tripTemplateId];
    return {
      template: tpl,
      reason: `You chose “${tpl.name}” — ${tpl.tagline.toLowerCase()}.`,
      scores: pickTemplate(media).scores,
    };
  }
  return pickTemplate(media);
}
