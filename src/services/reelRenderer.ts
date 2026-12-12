import type { MediaItem, StylePreset, Trip } from '../types';
import { cssFilter } from './grade';
import { coverRect } from './imageStudio';
import { formatTripDate } from './caption';

export interface ReelSegment {
  item: MediaItem;
  seconds: number;
  /** decoded bitmap for photos */
  bitmap?: ImageBitmap;
  video?: HTMLVideoElement;
  videoUrl?: string;
}

export interface ReelOptions {
  trip: Trip;
  segments: ReelSegment[];
  preset: StylePreset;
  width: number; // 720 or 1080
  fps: number;
  music?: Blob | null;
  musicVolume: number; // 0–1
  onProgress: (fraction: number, label: string) => void;
  signal: { cancelled: boolean };
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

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

/** Allocate segment durations summing to `total`, weighted by quality. */
export function allocateDurations(items: MediaItem[], total: number): number[] {
  // Title/end cards are overlays *inside* the first/last segments, so the
  // segments must sum to the full target duration (a "30s reel" is 30s).
  const body = Math.max(3, total);
  const weights = items.map((m) => {
    const base = 0.7 + ((m.analysis?.score ?? 50) / 100) * 0.9;
    return m.kind === 'video' ? base * 1.25 : base;
  });
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => Math.max(1.4, (w / sum) * body));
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

interface AudioMix {
  ctx: AudioContext;
  destination: MediaStreamAudioDestinationNode;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

async function setupMusic(blob: Blob, volume: number, duration: number): Promise<AudioMix | null> {
  try {
    const ctx = new AudioContext();
    const data = await blob.arrayBuffer();
    const buffer = await ctx.decodeAudioData(data);
    const destination = ctx.createMediaStreamDestination();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = buffer.duration < duration;
    const gain = ctx.createGain();
    const peak = Math.min(0.9, Math.max(0.05, volume));
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(peak, ctx.currentTime + Math.min(2.2, duration * 0.15));
    gain.gain.setValueAtTime(peak, ctx.currentTime + Math.max(0, duration - 2.6));
    gain.gain.linearRampToValueAtTime(0, ctx.currentTime + duration);
    source.connect(gain).connect(destination);
    source.start();
    source.stop(ctx.currentTime + duration + 0.1);
    return { ctx, destination, source, gain };
  } catch { return null; }
}

function drawPhoto(
  ctx: CanvasRenderingContext2D, bmp: ImageBitmap, W: number, H: number,
  progress: number, preset: StylePreset, direction: number,
) {
  const scale = 1.06 + easeInOut(progress) * 0.10;
  const panX = (direction > 0 ? 1 : -1) * (progress - 0.5) * W * 0.035;
  const dw = W * scale, dh = H * scale;
  const { sx, sy, sWid, sHei } = coverRect(bmp.width, bmp.height, dw, dh);
  ctx.save();
  ctx.filter = cssFilter(preset);
  ctx.drawImage(bmp, sx, sy, sWid, sHei, (W - dw) / 2 + panX, (H - dh) / 2, dw, dh);
  ctx.restore();
}

function drawVideoFrame(
  ctx: CanvasRenderingContext2D, video: HTMLVideoElement, W: number, H: number, preset: StylePreset,
) {
  if (!video.videoWidth || video.readyState < 2) return;
  const { sx, sy, sWid, sHei } = coverRect(video.videoWidth, video.videoHeight, W, H);
  ctx.save();
  ctx.filter = cssFilter(preset);
  ctx.drawImage(video, sx, sy, sWid, sHei, 0, 0, W, H);
  ctx.restore();
}

function applyOverlays(ctx: CanvasRenderingContext2D, W: number, H: number, preset: StylePreset) {
  if (preset.warmth !== 'rgba(255,255,255,0)') {
    ctx.save(); ctx.globalCompositeOperation = 'overlay'; ctx.fillStyle = preset.warmth; ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  if (preset.fade > 0) {
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = preset.fade * 0.5; ctx.fillStyle = '#f5efe4'; ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  if (preset.vignette > 0) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.8);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(12,8,4,${(preset.vignette * 0.6).toFixed(3)})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  if (preset.letterbox > 0) {
    const bar = Math.round(H * preset.letterbox * 0.5);
    ctx.fillStyle = '#0c0a09';
    ctx.fillRect(0, 0, W, bar); ctx.fillRect(0, H - bar, W, bar);
  }
}

function drawTitleCard(
  ctx: CanvasRenderingContext2D, W: number, H: number, alpha: number,
  title: string, subtitle: string, opening: boolean,
) {
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  const grad = ctx.createLinearGradient(0, opening ? H * 0.55 : H * 0.2, 0, opening ? H : H * 0.75);
  grad.addColorStop(0, 'rgba(8,6,4,0)');
  grad.addColorStop(1, 'rgba(8,6,4,0.66)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, opening ? H * 0.55 : 0, W, opening ? H * 0.45 : H * 0.75);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff7ea';
  const fontPx = Math.round(W * 0.085);
  ctx.font = `italic 500 ${fontPx}px Fraunces, Georgia, serif`;
  const ty = opening ? H * 0.845 : H * 0.665;
  ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 18;
  ctx.fillText(title, W / 2, ty, W * 0.86);
  if (subtitle) {
    ctx.font = `600 ${Math.round(W * 0.032)}px Inter, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,222,170,.95)';
    ctx.fillText(subtitle.toUpperCase(), W / 2, ty + fontPx * 0.72, W * 0.8);
  }
  ctx.restore();
}

/**
 * Renders a cinematic vertical reel in real time using Canvas capture +
 * MediaRecorder. Supports cancellation and progress. Music (user-supplied
 * audio only) is mixed via WebAudio with fades. Returns { blob, mime }.
 */
export async function renderReel(opts: ReelOptions): Promise<{ blob: Blob; mime: string }> {
  const { trip, segments, preset, width, fps, music, musicVolume, onProgress, signal } = opts;
  if (!segments.length) throw new Error('No media selected for this reel.');
  const W = width;
  const H = Math.round(width * (16 / 9));
  const total = segments.reduce((s, x) => s + x.seconds, 0);
  const OPEN = 2.0, END = 2.4, FADE = 0.6;

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const stream = (canvas as HTMLCanvasElement & { captureStream(fps: number): MediaStream }).captureStream(fps);

  const mix = music ? await setupMusic(music, musicVolume, total) : null;
  if (mix) {
    for (const track of mix.destination.stream.getAudioTracks()) stream.addTrack(track);
  }

  const mime = pickMime();
  if (!mime) throw new Error('Video recording is not supported in this browser. Try Chrome or Edge on desktop/Android, or Safari 17+ on iPhone.');
  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: width >= 1080 ? 10_000_000 : 6_000_000,
    audioBitsPerSecond: 128_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

  // Prepare segments (decode photos, open videos)
  for (let i = 0; i < segments.length; i++) {
    if (signal.cancelled) throw new DOMException('Cancelled', 'AbortError');
    const seg = segments[i];
    onProgress((i / segments.length) * 0.12, `Preparing ${seg.item.name}`);
    if (seg.item.kind === 'photo' && !seg.bitmap) seg.bitmap = await decodeBitmap(seg.item.blob);
    if (seg.item.kind === 'video' && !seg.video) {
      const opened = await openVideo(seg.item);
      seg.video = opened.video; seg.videoUrl = opened.url;
    }
  }

  const subtitle = [trip.locationLabel, formatTripDate(trip, segments.map((s) => s.item))].filter(Boolean).join('  ·  ');

  recorder.start(250);
  const startedAt = performance.now();
  let elapsed = 0;

  const drawAt = (t: number) => {
    // find segment
    let acc = 0, idx = 0;
    for (let i = 0; i < segments.length; i++) {
      if (t < acc + segments[i].seconds || i === segments.length - 1) { idx = i; break; }
      acc += segments[i].seconds;
    }
    const seg = segments[idx];
    const local = t - acc;
    const segLen = seg.seconds;
    const drawSeg = (s: ReelSegment, lt: number, alpha: number) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      const p = clamp01(lt / Math.max(0.01, s.seconds));
      if (s.bitmap) drawPhoto(ctx, s.bitmap, W, H, p, preset, idx % 2 === 0 ? 1 : -1);
      else if (s.video) drawVideoFrame(ctx, s.video, W, H, preset);
      ctx.restore();
    };
    drawSeg(seg, local, 1);
    // crossfade from previous
    if (local < FADE && idx > 0) {
      const prev = segments[idx - 1];
      ctx.save();
      ctx.globalAlpha = 1 - local / FADE;
      if (prev.bitmap) drawPhoto(ctx, prev.bitmap, W, H, 1, preset, 1);
      else if (prev.video && prev.video.videoWidth) drawVideoFrame(ctx, prev.video, W, H, preset);
      ctx.restore();
    }
    applyOverlays(ctx, W, H, preset);
    if (t < OPEN) drawTitleCard(ctx, W, H, clamp01(t / 0.8) * (1 - clamp01((t - (OPEN - 0.5)) / 0.5)), trip.name, subtitle || 'Travel Memories AI', true);
    if (t > total - END) {
      const a = clamp01((t - (total - END)) / 0.9);
      drawTitleCard(ctx, W, H, a, 'Until the next journey', subtitle ? `${trip.name} · ${subtitle}` : trip.name, false);
    }
  };

  try {
    let currentIdx = -1;
    await new Promise<void>((resolve, reject) => {
      const tick = () => {
        if (signal.cancelled) { reject(new DOMException('Cancelled', 'AbortError')); return; }
        elapsed = (performance.now() - startedAt) / 1000;
        if (elapsed >= total) { resolve(); return; }
        // segment transitions: start/stop videos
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
            const startAt = (seg.item.clipStart ?? 0) + (elapsed - acc);
            void (async () => {
              await seek(seg.video!, Math.min(startAt, Math.max(0, (seg.video!.duration || 1) - 0.1)));
              try { await seg.video!.play(); } catch { /* stay paused; frame still draws */ }
            })();
          }
          currentIdx = idx;
        }
        drawAt(elapsed);
        onProgress(0.12 + (elapsed / total) * 0.88, `Rendering… ${Math.round(elapsed)}s / ${Math.round(total)}s`);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  } finally {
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
