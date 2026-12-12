import type { MediaItem, StylePreset, StylePresetId } from '../types';

export const STYLE_PRESETS: Record<Exclude<StylePresetId, 'auto'>, StylePreset> = {
  cinematic: {
    id: 'cinematic', name: 'Cinematic Travel', tagline: 'Deep contrast, teal-warm split tone',
    brightness: 100, contrast: 116, saturate: 112, sepia: 6, hueRotate: -4,
    vignette: 0.34, fade: 0.04, warmth: 'rgba(255,166,66,0.07)', letterbox: 0.055,
  },
  natural: {
    id: 'natural', name: 'Natural & Realistic', tagline: 'True colours, gentle clarity',
    brightness: 102, contrast: 104, saturate: 106, sepia: 0, hueRotate: 0,
    vignette: 0.08, fade: 0, warmth: 'rgba(255,255,255,0)', letterbox: 0,
  },
  luxury: {
    id: 'luxury', name: 'Luxury Travel', tagline: 'Warm golds, soft glow, elegant blacks',
    brightness: 103, contrast: 110, saturate: 104, sepia: 14, hueRotate: -2,
    vignette: 0.26, fade: 0.10, warmth: 'rgba(255,190,90,0.10)', letterbox: 0.04,
  },
  mountain: {
    id: 'mountain', name: 'Mountain Adventure', tagline: 'Crisp air, bold skies, rugged contrast',
    brightness: 101, contrast: 122, saturate: 118, sepia: 0, hueRotate: 3,
    vignette: 0.22, fade: 0, warmth: 'rgba(120,170,255,0.05)', letterbox: 0.045,
  },
  minimal: {
    id: 'minimal', name: 'Minimal Aesthetic', tagline: 'Calm, airy, gently desaturated',
    brightness: 106, contrast: 96, saturate: 84, sepia: 4, hueRotate: 0,
    vignette: 0.03, fade: 0.14, warmth: 'rgba(255,244,220,0.08)', letterbox: 0,
  },
  editorial: {
    id: 'editorial', name: 'Instagram Editorial', tagline: 'Magazine punch, vibrant but tasteful',
    brightness: 102, contrast: 112, saturate: 124, sepia: 3, hueRotate: 0,
    vignette: 0.14, fade: 0.02, warmth: 'rgba(255,170,80,0.05)', letterbox: 0.03,
  },
  nostalgic: {
    id: 'nostalgic', name: 'Nostalgic Memories', tagline: 'Film warmth, soft grain, golden haze',
    brightness: 104, contrast: 100, saturate: 94, sepia: 26, hueRotate: -3,
    vignette: 0.38, fade: 0.16, warmth: 'rgba(255,176,102,0.12)', letterbox: 0.06,
  },
};

export function cssFilter(p: StylePreset): string {
  return `brightness(${p.brightness}%) contrast(${p.contrast}%) saturate(${p.saturate}%) sepia(${p.sepia}%) hue-rotate(${p.hueRotate}deg)`;
}

/**
 * Auto style: weighted vote from scene labels + colour temperature of the
 * best-scoring photos. Deterministic and explainable.
 */
export function resolveAutoStyle(media: MediaItem[]): Exclude<StylePresetId, 'auto'> {
  const usable = media.filter((m) => m.analysis && !m.isDuplicateOf);
  if (!usable.length) return 'cinematic';
  const votes: Record<string, number> = { cinematic: 0, natural: 0, luxury: 0, mountain: 0, minimal: 0, editorial: 0, nostalgic: 0 };
  let warmSum = 0, warmN = 0;
  for (const m of usable) {
    const a = m.analysis!;
    const w = Math.max(1, a.score / 25);
    switch (a.scene) {
      case 'sunset': votes.cinematic += 3 * w; votes.luxury += 2 * w; votes.nostalgic += 1.5 * w; break;
      case 'mountain': votes.mountain += 3.5 * w; votes.cinematic += 1 * w; break;
      case 'city': votes.editorial += 3 * w; votes.luxury += 1 * w; break;
      case 'people': votes.natural += 2 * w; votes.editorial += 1.5 * w; break;
      case 'nature': votes.natural += 2 * w; votes.mountain += 1 * w; break;
      case 'water': votes.minimal += 2 * w; votes.luxury += 1.5 * w; break;
      case 'road': votes.cinematic += 2 * w; votes.nostalgic += 1 * w; break;
      default: votes.natural += 1 * w;
    }
    if (a.dominantHue >= 0) {
      const warm = a.dominantHue < 70 || a.dominantHue > 320 ? 1 : a.dominantHue < 160 ? 0.35 : 0;
      warmSum += warm * w; warmN += w;
    }
  }
  const warmthRatio = warmN ? warmSum / warmN : 0.4;
  if (warmthRatio > 0.72) votes.luxury += usable.length * 0.35;
  const best = Object.entries(votes).sort((x, y) => y[1] - x[1])[0][0];
  return best as Exclude<StylePresetId, 'auto'>;
}

export function presetFor(id: StylePresetId, media: MediaItem[]): StylePreset {
  const resolved = id === 'auto' ? resolveAutoStyle(media) : id;
  return STYLE_PRESETS[resolved];
}
export function resolvedStyleId(id: StylePresetId, media: MediaItem[]): Exclude<StylePresetId, 'auto'> {
  return id === 'auto' ? resolveAutoStyle(media) : id;
}
