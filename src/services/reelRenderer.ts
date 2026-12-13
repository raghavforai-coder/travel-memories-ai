import type { MediaItem, OverlayStyle, StylePreset, Trip } from '../types';
import { cssFilter } from './grade';
import { formatTripDate } from './caption';
import type { ReelTemplate } from './templates';

export interface ReelSegment {
  item: MediaItem;
  seconds: number;
  /** video only: source start offset seconds (overrides analyser clipStart) */
  startOffset?: number;
  /** video only: playback speed multiplier */
  speed?: number;
  /** burned-in per-scene caption */
  overlayText?: string;
  overlayPos?: 'top' | 'center' | 'bottom';
  overlayStyle?: OverlayStyle;
  /** mute this segment's original clip audio */
  muted?: boolean;
  bitmap?: ImageBitmap;
  video?: HTMLVideoElement;
  videoUrl?: string;
}

const segRate = (seg: ReelSegment, fallback: number) => seg.speed ?? fallback;
const segStart = (seg: ReelSegment) => seg.startOffset ?? seg.item.clipStart ?? 0;

export interface ReelOptions {
  trip: Trip;
  segments: ReelSegment[];
  preset: StylePreset;
  template: ReelTemplate;
  width: number; // 720 or 1080
  fps: number;
  /** bitrate tier; defaults to high */
  exportQuality?: 'high' | 'balanced' | 'fast';
  /** user-supplied soundtrack blob */
  music?: Blob | null;
  /** generative soundtrack buffer (takes precedence when both present) */
  musicBuffer?: AudioBuffer | null;
  /** kinetic hook caption drawn word-by-word over the second shot */
  hookText?: string;
  /** mix original clip audio under the soundtrack (ducked when music plays) */
  originalAudio?: boolean;
  /** original clip audio level 0–1 (default ~0.2 under music, 0.75 solo) */
  clipVolume?: number;
  musicVolume: number;
  onProgress: (fraction: number, label: string) => void;
  signal: { cancelled: boolean };
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function pickMime(): string {
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const c of candidates) {
    try { if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c)) return c; } catch { /* noop */ }
  }
  return '';
}

export function extensionForMime(mime: string): string {
  return mime.includes('mp4') ? 'mp4' : 'webm';
}

/** Allocate segment durations summing exactly to `total`. */
export function allocateDurations(items: MediaItem[], total: number): number[] {
  const weights = items.map((m) => {
    const base = 0.7 + ((m.analysis?.score ?? 50) / 100) * 0.9;
    return m.kind === 'video' ? base * 1.25 : base;
  });
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const raw = weights.map((w) => (w / sum) * total);
  return fixSum(raw, total);
}

function fixSum(durs: number[], total: number): number[] {
  const s = durs.reduce((a, b) => a + b, 0);
  if (!durs.length || !s) return durs;
  const scaled = durs.map((d) => (d / s) * total);
  const diff = total - scaled.reduce((a, b) => a + b, 0);
  let maxI = 0;
  scaled.forEach((d, i) => { if (d > scaled[maxI]) maxI = i; });
  scaled[maxI] = Math.round((scaled[maxI] + diff) * 100) / 100;
  return scaled.map((d) => Math.round(d * 100) / 100);
}

/**
 * Template-aware pacing: every cut lands on the music's beat grid (the
 * generative soundtrack runs at the template BPM), with shot lengths
 * clamped to the template's rhythm range. BeatSync templates cut faster.
 */
export function allocateTemplateDurations(items: MediaItem[], total: number, tpl: ReelTemplate): number[] {
  if (!items.length) return [];
  const secPerBeat = 60 / tpl.bpm;
  let durs = allocateDurations(items, total);
  durs = durs.map((d) => Math.max(secPerBeat * 2, Math.round(d / secPerBeat) * secPerBeat));
  durs = durs.map((d) => Math.min(Math.max(d, tpl.minShot), tpl.beatSync ? tpl.maxShot * 1.6 : tpl.maxShot));
  return fixSum(durs, total);
}

async function decodeBitmap(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob);
}

async function openVideo(item: MediaItem): Promise<{ video: HTMLVideoElement; url: string }> {
  const url = URL.createObjectURL(item.blob);
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto'; video.loop = false;
  await new Promise<void>((res, rej) => {
    video.onloadedmetadata = () => res();
    video.onerror = () => rej(new Error(`Could not read ${item.name}`));
    video.src = url;
  });
  return { video, url };
}

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((res) => {
    const done = () => { video.removeEventListener('seeked', done); res(); };
    video.addEventListener('seeked', done);
    video.currentTime = t;
    setTimeout(() => { video.removeEventListener('seeked', done); res(); }, 2500);
  });
}

/**
 * Offline soundtrack mixdown: generative/custom music plus original clip
 * audio aligned sample-accurately to each video segment (ducked beneath
 * music). Deterministic and immune to autoplay policies that silence live
 * element routing. Returns null when there is nothing to mix.
 */
async function buildMixedSoundtrack(
  segments: ReelSegment[], segStarts: number[], total: number,
  musicBuffer: AudioBuffer | null, musicBlob: Blob | null,
  musicVolume: number, originalAudio: boolean, videoRate: number,
  clipVolume?: number,
): Promise<AudioBuffer | null> {
  const OC = typeof window !== 'undefined'
    ? (window.OfflineAudioContext || (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext)
    : undefined;
  if (!OC) return null;
  try {
    const decoder = new OC(2, 44100, 44100);
    let musicBuf: AudioBuffer | null = musicBuffer;
    if (!musicBuf && musicBlob) {
      try { musicBuf = await decoder.decodeAudioData(await musicBlob.arrayBuffer()); } catch { musicBuf = null; }
    }
    const clipBuffers = new Map<string, AudioBuffer>();
    if (originalAudio) {
      for (const seg of segments) {
        if (seg.item.kind !== 'video') continue;
        if (seg.item.blob.size > 200 * 1024 * 1024) continue; // memory guard for very large clips
        try {
          clipBuffers.set(seg.item.id, await decoder.decodeAudioData(await seg.item.blob.arrayBuffer()));
        } catch { /* unsupported codec for audio decode — video stays silent */ }
      }
    }
    if (!musicBuf && !clipBuffers.size) return null;
    const sr = 44100;
    const ctx = new OC(2, Math.ceil(sr * total), sr);
    const master = ctx.createGain();
    master.gain.value = 0.92;
    master.connect(ctx.destination);
    if (musicBuf) {
      const src = ctx.createBufferSource();
      src.buffer = musicBuf;
      src.loop = musicBuf.duration < total - 0.05;
      const g = ctx.createGain();
      const peak = Math.min(0.85, Math.max(0.05, musicVolume));
      g.gain.setValueAtTime(0, 0);
      g.gain.linearRampToValueAtTime(peak, Math.min(2.2, total * 0.15));
      g.gain.setValueAtTime(peak, Math.max(0.5, total - 2.8));
      g.gain.linearRampToValueAtTime(0, total);
      src.connect(g).connect(master);
      src.start(0, 0, total);
    }
    const clipLevel = (clipVolume != null ? Math.min(1, Math.max(0, clipVolume)) : musicBuf ? 0.2 : 0.75);
    segments.forEach((seg, i) => {
      if (seg.muted) return;
      const buf = clipBuffers.get(seg.item.id);
      if (!buf) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = segRate(seg, videoRate);
      const g = ctx.createGain();
      const at = segStarts[i];
      // offset is in source-buffer seconds; playbackRate handles the speed
      const off = segStart(seg);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(clipLevel, at + 0.18);
      g.gain.setValueAtTime(clipLevel, Math.max(at, at + seg.seconds - 0.18));
      g.gain.linearRampToValueAtTime(0, at + seg.seconds);
      src.connect(g).connect(master);
      try { src.start(at, Math.min(off, Math.max(0, buf.duration - 0.1)), seg.seconds); } catch { /* clip shorter than window */ }
    });
    return await ctx.startRendering();
  } catch {
    return null;
  }
}

interface AudioMix { ctx: AudioContext; destination: MediaStreamAudioDestinationNode }

async function startMusicTrack(
  source: AudioBuffer | Blob, volume: number, duration: number,
): Promise<AudioMix | null> {
  try {
    const ctx = new AudioContext();
    const buffer = source instanceof Blob ? await ctx.decodeAudioData(await source.arrayBuffer()) : source;
    const destination = ctx.createMediaStreamDestination();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = buffer.duration < duration - 0.05;
    const gain = ctx.createGain();
    const peak = Math.min(0.9, Math.max(0.05, volume));
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + Math.min(2.2, duration * 0.15));
    gain.gain.setValueAtTime(peak, t + Math.max(0.5, duration - 2.8));
    gain.gain.linearRampToValueAtTime(0, t + duration + 0.05);
    src.connect(gain).connect(destination);
    src.start();
    return { ctx, destination };
  } catch { return null; }
}

// ── Frame drawing ──────────────────────────────────────────────────────────

interface DrawOpts { alpha?: number; extraBlur?: number; translateX?: number }

function drawCover(
  ctx: CanvasRenderingContext2D, src: CanvasImageSource, sw: number, sh: number,
  W: number, H: number, filter: string,
  scale = 1, tx = 0, ty = 0,
) {
  if (!sw || !sh) return;
  const base = Math.max(W / sw, H / sh) * scale;
  const dw = sw * base, dh = sh * base;
  ctx.drawImage(src, (W - dw) / 2 + tx, (H - dh) / 2 + ty, dw, dh);
}

function segSource(seg: ReelSegment): { src: CanvasImageSource; sw: number; sh: number } | null {
  if (seg.bitmap) return { src: seg.bitmap, sw: seg.bitmap.width, sh: seg.bitmap.height };
  if (seg.video && seg.video.videoWidth && seg.video.readyState >= 2) {
    return { src: seg.video, sw: seg.video.videoWidth, sh: seg.video.videoHeight };
  }
  return null;
}

function drawSegment(
  ctx: CanvasRenderingContext2D, seg: ReelSegment, progress: number, localT: number,
  tGlobal: number, idx: number, W: number, H: number,
  preset: StylePreset, tpl: ReelTemplate, opts: DrawOpts = {},
) {
  const found = segSource(seg);
  if (!found) return;
  const { src, sw, sh } = found;
  const dir = idx % 2 === 0 ? 1 : -1;
  const baseFilter = cssFilter(preset) + (opts.extraBlur ? ` blur(${opts.extraBlur.toFixed(1)}px)` : '');
  const p = clamp01(progress);

  ctx.save();
  if (opts.translateX) {
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    ctx.translate(opts.translateX, 0);
  }
  ctx.globalAlpha = opts.alpha ?? 1;

  const motion = tpl.motionCycle?.[idx % tpl.motionCycle.length] ?? tpl.motion;
  switch (motion) {
    case 'parallax': {
      // blurred, darkened backdrop drifting one way; sharp subject drifting the other
      ctx.save();
      ctx.filter = `${baseFilter} blur(26px) brightness(72%) saturate(115%)`;
      drawCover(ctx, src, sw, sh, W, H, baseFilter, 1.24, -dir * (p - 0.5) * W * 0.06, 0);
      ctx.restore();
      ctx.save();
      ctx.filter = baseFilter;
      drawCover(ctx, src, sw, sh, W, H, baseFilter, 1.06 + easeInOut(p) * 0.05, dir * (p - 0.5) * W * 0.028, 0);
      ctx.restore();
      break;
    }
    case 'pan': {
      ctx.save();
      ctx.filter = baseFilter;
      drawCover(ctx, src, sw, sh, W, H, baseFilter, 1.38, dir * lerp(-W * 0.14, W * 0.14, easeInOut(p)), 0);
      ctx.restore();
      break;
    }
    case 'pushin': {
      ctx.save();
      ctx.filter = baseFilter;
      drawCover(ctx, src, sw, sh, W, H, baseFilter, lerp(1.27, 1.03, easeOut(p)), dir * (p - 0.5) * W * 0.012, 0);
      ctx.restore();
      break;
    }
    case 'float': {
      ctx.save();
      ctx.filter = baseFilter;
      const bob = Math.sin(tGlobal * 0.65 + idx * 1.7) * H * 0.011;
      const breathe = 1.1 + 0.018 * Math.sin(tGlobal * 0.85 + idx);
      drawCover(ctx, src, sw, sh, W, H, baseFilter, breathe, 0, bob);
      ctx.restore();
      break;
    }
    case 'punch': {
      ctx.save();
      ctx.filter = baseFilter;
      const pulse = 0.085 * Math.exp(-localT * 4.5);
      drawCover(ctx, src, sw, sh, W, H, baseFilter, 1.07 + easeInOut(p) * 0.05 + pulse, 0, 0);
      ctx.restore();
      break;
    }
    default: { // kenburns
      ctx.save();
      ctx.filter = baseFilter;
      drawCover(ctx, src, sw, sh, W, H, baseFilter, 1.07 + easeInOut(p) * 0.09, dir * (p - 0.5) * W * 0.032, (p - 0.5) * H * 0.008);
      ctx.restore();
    }
  }
  ctx.restore();
}

function applyOverlays(
  ctx: CanvasRenderingContext2D, W: number, H: number, preset: StylePreset,
  tpl: ReelTemplate, t: number, grainTiles: HTMLCanvasElement[],
) {
  if (preset.warmth !== 'rgba(255,255,255,0)') {
    ctx.save(); ctx.globalCompositeOperation = 'overlay'; ctx.fillStyle = preset.warmth; ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  if (preset.fade > 0) {
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = preset.fade * 0.5; ctx.fillStyle = '#f5efe4'; ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  if (tpl.lightLeak) {
    const lx = W * (0.72 - 0.22 * (0.5 + 0.5 * Math.sin(t * 0.21)));
    const ly = H * 0.12;
    const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, W * 0.75);
    const a = 0.1 + 0.045 * Math.sin(t * 0.4);
    g.addColorStop(0, `rgba(255,190,110,${Math.max(0, a).toFixed(3)})`);
    g.addColorStop(1, 'rgba(255,190,110,0)');
    ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  if (preset.vignette > 0) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.8);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(12,8,4,${(preset.vignette * 0.6).toFixed(3)})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  if (tpl.grain > 0 && grainTiles.length) {
    const tile = grainTiles[Math.floor(t * 12) % grainTiles.length];
    ctx.save();
    ctx.globalAlpha = tpl.grain * 0.11 * (1 + 0.18 * Math.sin(t * 11.3));
    ctx.globalCompositeOperation = 'overlay';
    const pat = ctx.createPattern(tile, 'repeat');
    if (pat) { ctx.fillStyle = pat; ctx.fillRect(0, 0, W, H); }
    ctx.restore();
  }
  const lb = tpl.letterbox;
  if (lb > 0) {
    const open = tpl.letterboxAnim ? easeOut(clamp01(t / 1.4)) : 1;
    const bar = Math.round(H * lb * 0.5 * open);
    if (bar > 0) {
      ctx.fillStyle = '#0c0a09';
      ctx.fillRect(0, 0, W, bar); ctx.fillRect(0, H - bar, W, bar);
    }
  }
}

function makeGrainTiles(): HTMLCanvasElement[] {
  const tiles: HTMLCanvasElement[] = [];
  for (let k = 0; k < 6; k++) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const g = c.getContext('2d')!;
    const img = g.createImageData(256, 256);
    let s = 987654 + k * 12345;
    const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 118 + rnd() * 40;
      img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    tiles.push(c);
  }
  return tiles;
}

function spaced(text: string): string {
  return text.split('').join('  ');
}

function drawTitleCard(
  ctx: CanvasRenderingContext2D, W: number, H: number, alpha: number,
  title: string, subtitle: string, opening: boolean, tpl: ReelTemplate,
) {
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  const bottom = opening;
  const grad = ctx.createLinearGradient(0, bottom ? H * 0.52 : H * 0.18, 0, bottom ? H : H * 0.78);
  grad.addColorStop(0, 'rgba(8,6,4,0)');
  grad.addColorStop(1, 'rgba(8,6,4,0.68)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, bottom ? H * 0.52 : 0, W, bottom ? H * 0.48 : H * 0.78);
  ctx.shadowColor = 'rgba(0,0,0,.45)';
  ctx.shadowBlur = 18;

  const baseY = opening ? H * 0.845 : H * 0.665;
  const accent = '#ffcf8a';
  const setSpacing = (px: number) => {
    try { (ctx as unknown as { letterSpacing: string }).letterSpacing = `${px}px`; } catch { /* unsupported */ }
  };

  if (tpl.titleStyle === 'bold') {
    ctx.textAlign = 'left';
    const x = W * 0.09;
    ctx.fillStyle = accent;
    ctx.fillRect(x, baseY - W * 0.115, W * 0.1, Math.max(3, W * 0.008));
    ctx.fillStyle = '#fff7ea';
    ctx.font = `800 ${Math.round(W * 0.068)}px Inter, system-ui, sans-serif`;
    ctx.fillText(title.toUpperCase(), x, baseY, W * 0.84);
    if (subtitle) {
      setSpacing(W * 0.006);
      ctx.font = `600 ${Math.round(W * 0.03)}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(255,222,170,.95)';
      ctx.fillText(subtitle.toUpperCase(), x, baseY + W * 0.062, W * 0.84);
      setSpacing(0);
    }
  } else if (tpl.titleStyle === 'minimal') {
    ctx.textAlign = 'left';
    const x = W * 0.09;
    ctx.fillStyle = 'rgba(255,247,234,.95)';
    setSpacing(W * 0.012);
    ctx.font = `500 ${Math.round(W * 0.042)}px Inter, system-ui, sans-serif`;
    ctx.fillText(title.toUpperCase(), x, baseY, W * 0.84);
    setSpacing(0);
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    ctx.fillRect(x, baseY + W * 0.03, W * 0.16, 2);
    if (subtitle) {
      ctx.font = `400 ${Math.round(W * 0.028)}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,.8)';
      ctx.fillText(subtitle, x, baseY + W * 0.085, W * 0.84);
    }
  } else if (tpl.titleStyle === 'film') {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff3da';
    ctx.font = `italic 500 ${Math.round(W * 0.08)}px Fraunces, Georgia, serif`;
    ctx.fillText(title, W / 2, baseY, W * 0.86);
    ctx.fillStyle = accent;
    const lw = W * 0.22;
    ctx.fillRect(W / 2 - lw / 2, baseY + W * 0.045, lw, 2);
    if (subtitle) {
      ctx.font = `italic 400 ${Math.round(W * 0.034)}px Fraunces, Georgia, serif`;
      ctx.fillStyle = 'rgba(255,240,214,.9)';
      ctx.fillText(subtitle, W / 2, baseY + W * 0.105, W * 0.8);
    }
  } else { // serif
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff7ea';
    const fontPx = Math.round(W * 0.085);
    ctx.font = `italic 500 ${fontPx}px Fraunces, Georgia, serif`;
    ctx.fillText(title, W / 2, baseY, W * 0.86);
    if (subtitle) {
      setSpacing(W * 0.008);
      ctx.font = `600 ${Math.round(W * 0.032)}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(255,222,170,.95)';
      ctx.fillText(subtitle.toUpperCase(), W / 2, baseY + fontPx * 0.72, W * 0.8);
      setSpacing(0);
    }
  }
  void spaced;
  ctx.restore();
}

/** Kinetic hook caption: words pop in one-by-one over the second shot. */
function drawHookText(
  ctx: CanvasRenderingContext2D, W: number, H: number, text: string,
  progress: number, tpl: ReelTemplate,
) {
  const words = text.split(/\s+/).filter(Boolean).slice(0, 9);
  if (!words.length) return;
  const shown = Math.min(words.length, 1 + Math.floor(clamp01(progress * 1.15) * words.length));
  const fade = clamp01((progress - 0.82) / 0.18);
  ctx.save();
  ctx.globalAlpha = 1 - fade;
  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(0,0,0,.55)';
  ctx.shadowBlur = 14;
  const y = H * 0.78;
  const line = words.slice(0, shown).join(' ');
  if (tpl.titleStyle === 'bold') {
    ctx.font = `800 ${Math.round(W * 0.052)}px Inter, system-ui, sans-serif`;
    ctx.fillStyle = '#fff7ea';
    ctx.fillText(line.toUpperCase(), W / 2, y, W * 0.86);
    ctx.fillStyle = '#ffcf8a';
    ctx.fillRect(W / 2 - W * 0.05, y + W * 0.03, W * 0.1, Math.max(3, W * 0.007));
  } else {
    ctx.font = `italic 500 ${Math.round(W * 0.058)}px Fraunces, Georgia, serif`;
    ctx.fillStyle = '#fff7ea';
    ctx.fillText(line, W / 2, y, W * 0.86);
  }
  ctx.restore();
}

/** Per-scene burned-in caption (user text from the timeline editor). */
function drawSceneOverlay(
  ctx: CanvasRenderingContext2D, W: number, H: number,
  text: string, pos: 'top' | 'center' | 'bottom',
  local: number, segSeconds: number, tpl: ReelTemplate,
  style?: OverlayStyle,
) {
  const clean = text.trim().slice(0, 90);
  if (!clean) return;
  const fadeIn = clamp01(local / 0.3);
  const fadeOut = clamp01((segSeconds - local) / 0.3);
  const alpha = Math.min(fadeIn, fadeOut);
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  const effStyle: OverlayStyle = style ?? (tpl.titleStyle === 'bold' ? 'bold' : tpl.titleStyle === 'film' ? 'film' : 'clean');
  const bold = effStyle === 'bold';
  const fontPx = Math.round(W * (bold ? 0.05 : effStyle === 'clean' ? 0.048 : 0.055));
  ctx.font = bold
    ? `800 ${fontPx}px Inter, system-ui, sans-serif`
    : effStyle === 'clean'
      ? `500 ${fontPx}px Inter, system-ui, sans-serif`
      : `italic 500 ${fontPx}px Fraunces, Georgia, serif`;
  const label = bold ? clean.toUpperCase() : clean;
  const maxW = W * 0.82;
  let shown = label;
  while (shown.length > 1 && ctx.measureText(shown).width > maxW) shown = shown.slice(0, -1);
  if (shown !== label) shown += '…';
  const tw = ctx.measureText(shown).width;
  const y = pos === 'top' ? H * 0.13 : pos === 'center' ? H * 0.5 : H * 0.82;
  // pill backdrop
  const padX = W * 0.035, padY = fontPx * 0.42;
  const bw = tw + padX * 2, bh = fontPx + padY * 2;
  const bx = (W - bw) / 2, by = y - bh / 2;
  ctx.beginPath();
  const r = bh / 2;
  ctx.moveTo(bx + r, by);
  ctx.arcTo(bx + bw, by, bx + bw, by + bh, r);
  ctx.arcTo(bx + bw, by + bh, bx, by + bh, r);
  ctx.arcTo(bx, by + bh, bx, by, r);
  ctx.arcTo(bx, by, bx + bw, by, r);
  ctx.closePath();
  ctx.fillStyle = 'rgba(10,7,4,0.52)';
  ctx.fill();
  ctx.fillStyle = '#fff7ea';
  ctx.shadowColor = 'rgba(0,0,0,.4)';
  ctx.shadowBlur = 6;
  ctx.fillText(shown, W / 2, y + fontPx * 0.36, maxW);
  ctx.restore();
}

/**
 * Renders a cinematic vertical reel in real time: template motion per shot,
 * template transition grammar, animated title cards, optional generative or
 * user soundtrack. Progress + cancellation supported.
 */
export async function renderReel(opts: ReelOptions): Promise<{ blob: Blob; mime: string }> {
  const { trip, segments, preset, template: tpl, width, fps, music, musicBuffer, hookText, originalAudio, musicVolume, onProgress, signal } = opts;
  if (!segments.length) throw new Error('No media selected for this reel.');
  try { await document.fonts.ready; } catch { /* typography falls back gracefully */ }
  const W = width;
  const H = Math.round(width * (16 / 9));
  const total = segments.reduce((s, x) => s + x.seconds, 0);
  const OPEN = 2.0, END = 2.4;

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const stream = (canvas as HTMLCanvasElement & { captureStream(fps: number): MediaStream }).captureStream(fps);

  const segStarts: number[] = [];
  { let acc = 0; for (const s of segments) { segStarts.push(acc); acc += s.seconds; } }
  const videoRate = tpl.motion === 'punch' ? 1.12 : tpl.motion === 'pushin' ? 0.92 : 1;
  const mixed = await buildMixedSoundtrack(
    segments, segStarts, total, musicBuffer ?? null, music ?? null,
    musicVolume, originalAudio === true, videoRate, opts.clipVolume,
  );
  const mix = mixed ? await startMusicTrack(mixed, 0.9, total) : null;
  if (mix) {
    for (const track of mix.destination.stream.getAudioTracks()) stream.addTrack(track);
  }

  const mime = pickMime();
  if (!mime) throw new Error('Video recording is not supported in this browser. Try Chrome or Edge on desktop/Android, or Safari 17+ on iPhone.');
  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: (() => {
      const tier = opts.exportQuality ?? 'high';
      if (width >= 1080) return tier === 'fast' ? 5_000_000 : tier === 'balanced' ? 8_000_000 : 12_000_000;
      return tier === 'fast' ? 3_500_000 : tier === 'balanced' ? 5_000_000 : 6_500_000;
    })(),
    audioBitsPerSecond: 160_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

  for (let i = 0; i < segments.length; i++) {
    if (signal.cancelled) throw new DOMException('Cancelled', 'AbortError');
    const seg = segments[i];
    onProgress((i / segments.length) * 0.1, `Preparing ${seg.item.name}`);
    if (seg.item.kind === 'photo' && !seg.bitmap) seg.bitmap = await decodeBitmap(seg.item.blob);
    if (seg.item.kind === 'video' && !seg.video) {
      const opened = await openVideo(seg.item);
      seg.video = opened.video; seg.videoUrl = opened.url;
    }
  }

  const subtitle = [trip.locationLabel, formatTripDate(trip, segments.map((s) => s.item))].filter(Boolean).join('  ·  ');
  const grainTiles = tpl.grain > 0 ? makeGrainTiles() : [];
  const FADE = tpl.transitionDur;

  recorder.start(250);
  const startedAt = performance.now();

  const drawAt = (t: number) => {
    let acc = 0, idx = 0;
    for (let i = 0; i < segments.length; i++) {
      if (t < acc + segments[i].seconds || i === segments.length - 1) { idx = i; break; }
      acc += segments[i].seconds;
    }
    const seg = segments[idx];
    const local = t - acc;
    const prog = clamp01(local / Math.max(0.01, seg.seconds));

    if (idx > 0 && local < FADE) {
      const prev = segments[idx - 1];
      const k = local / FADE;
      switch (tpl.transition) {
        case 'dip': {
          drawSegment(ctx, prev, 1, prev.seconds, acc, idx - 1, W, H, preset, tpl, {});
          ctx.save();
          ctx.fillStyle = `rgba(0,0,0,${(Math.sin(Math.PI * k) * 0.92).toFixed(3)})`;
          ctx.fillRect(0, 0, W, H);
          ctx.restore();
          drawSegment(ctx, seg, prog, local, t, idx, W, H, preset, tpl, { alpha: clamp01((k - 0.4) / 0.6) });
          break;
        }
        case 'flash': {
          drawSegment(ctx, prev, 1, prev.seconds, acc, idx - 1, W, H, preset, tpl, {});
          drawSegment(ctx, seg, prog, local, t, idx, W, H, preset, tpl, { alpha: clamp01(k * 1.4) });
          ctx.save();
          ctx.fillStyle = `rgba(255,246,230,${((1 - k) * 0.5).toFixed(3)})`;
          ctx.fillRect(0, 0, W, H);
          ctx.restore();
          break;
        }
        case 'slide': {
          drawSegment(ctx, prev, 1, prev.seconds, acc, idx - 1, W, H, preset, tpl, {});
          drawSegment(ctx, seg, prog, local, t, idx, W, H, preset, tpl, { translateX: (1 - easeOut(k)) * W });
          break;
        }
        case 'blur': {
          drawSegment(ctx, prev, 1, prev.seconds, acc, idx - 1, W, H, preset, tpl, { alpha: 1 - k * 0.6, extraBlur: k * 20 });
          drawSegment(ctx, seg, prog, local, t, idx, W, H, preset, tpl, { alpha: clamp01(k * 1.3), extraBlur: (1 - k) * 20 });
          break;
        }
        default: { // crossfade
          drawSegment(ctx, prev, 1, prev.seconds, acc, idx - 1, W, H, preset, tpl, {});
          drawSegment(ctx, seg, prog, local, t, idx, W, H, preset, tpl, { alpha: k });
        }
      }
    } else {
      drawSegment(ctx, seg, prog, local, t, idx, W, H, preset, tpl, {});
    }

    applyOverlays(ctx, W, H, preset, tpl, t, grainTiles);
    if (seg.overlayText?.trim()) {
      drawSceneOverlay(ctx, W, H, seg.overlayText, seg.overlayPos ?? 'bottom', local, seg.seconds, tpl, seg.overlayStyle);
    }
    if (hookText && idx === 1 && t > OPEN + 0.3) {
      drawHookText(ctx, W, H, hookText, clamp01((local - 0.3) / Math.max(0.5, seg.seconds - 0.3)), tpl);
    }
    if (t < OPEN) {
      drawTitleCard(ctx, W, H, clamp01(t / 0.8) * (1 - clamp01((t - (OPEN - 0.5)) / 0.5)), trip.name, subtitle || 'Travel Memories AI', true, tpl);
    }
    if (t > total - END) {
      const a = clamp01((t - (total - END)) / 0.9);
      drawTitleCard(ctx, W, H, a, 'Until the next journey', subtitle ? `${trip.name} · ${subtitle}` : trip.name, false, tpl);
    }
  };

  let driveTimer: ReturnType<typeof setInterval> | undefined;
  try {
    let currentIdx = -1;
    let lastDrawMs = -1;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = () => { if (!settled) { settled = true; reject(new DOMException('Cancelled', 'AbortError')); } };
      const done = () => { if (!settled) { settled = true; resolve(); } };
      // Returns true when the reel timeline is complete. Drawing is driven by
      // BOTH requestAnimationFrame (smooth when visible) and a wall-clock
      // interval (keeps the canvas truthful to the recording timestamp when
      // the tab is throttled/backgrounded, where rAF pauses entirely).
      const step = (): boolean => {
        if (signal.cancelled) { fail(); return true; }
        const now = performance.now();
        if (now - lastDrawMs < 8) return false;
        lastDrawMs = now;
        const elapsed = (now - startedAt) / 1000;
        if (elapsed >= total) { done(); return true; }
        let acc = 0, idx = 0;
        for (let i = 0; i < segments.length; i++) {
          if (elapsed < acc + segments[i].seconds || i === segments.length - 1) { idx = i; break; }
          acc += segments[i].seconds;
        }
        if (idx !== currentIdx) {
          if (currentIdx >= 0) {
            const prev = segments[currentIdx];
            if (prev.video) { try { prev.video.pause(); } catch { /* noop */ } }
          }
          const seg = segments[idx];
          if (seg.video) {
            const rate = segRate(seg, tpl.motion === 'punch' ? 1.12 : tpl.motion === 'pushin' ? 0.92 : 1);
            const startAt = segStart(seg) + (elapsed - acc) * rate;
            seg.video.playbackRate = rate;
            void (async () => {
              await seek(seg.video!, Math.min(startAt, Math.max(0, (seg.video!.duration || 1) - 0.1)));
              try { await seg.video!.play(); } catch { /* frame still draws */ }
            })();
          }
          currentIdx = idx;
        }
        drawAt(elapsed);
        onProgress(0.1 + (elapsed / total) * 0.9, `Rendering… ${Math.round(elapsed)}s / ${Math.round(total)}s`);
        return false;
      };
      const rafLoop = () => {
        if (settled) return;
        if (!document.hidden && step()) return;
        requestAnimationFrame(rafLoop);
      };
      driveTimer = setInterval(() => { step(); }, 33);
      requestAnimationFrame(rafLoop);
    });
  } finally {
    if (driveTimer) clearInterval(driveTimer);
    for (const seg of segments) {
      if (seg.video) { try { seg.video.pause(); seg.video.removeAttribute('src'); seg.video.load(); } catch { /* noop */ } }
      if (seg.videoUrl) URL.revokeObjectURL(seg.videoUrl);
      if (seg.bitmap) seg.bitmap.close();
    }
    if (recorder.state !== 'inactive') {
      await new Promise<void>((res) => { recorder.onstop = () => res(); try { recorder.stop(); } catch { res(); } });
    }
    if (mix) { try { await mix.ctx.close(); } catch { /* noop */ } }
    for (const t of stream.getTracks()) t.stop();
  }
  if (signal.cancelled) throw new DOMException('Cancelled', 'AbortError');
  const blob = new Blob(chunks, { type: mime.split(';')[0] });
  if (!blob.size) throw new Error('The renderer produced an empty file. Please try a shorter reel or fewer clips.');
  return { blob, mime: blob.type };
}
