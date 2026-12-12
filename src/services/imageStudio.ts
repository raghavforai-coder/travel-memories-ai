import type { MediaItem, StylePreset } from '../types';
import { cssFilter } from './grade';

export function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not decode image')); };
    img.src = url;
    // keep url alive while img referenced by canvas draws in same tick chain;
    // callers revoke via img.dataset? Simpler: revoke after load + draw uses decoded bitmap.
    img.addEventListener('load', () => setTimeout(() => URL.revokeObjectURL(url), 4000));
  });
}

/** Extract a representative frame from a video blob at its chosen clip moment. */
export async function videoFrameAt(blob: Blob, atSeconds: number): Promise<HTMLVideoElement> {
  const url = URL.createObjectURL(blob);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  await new Promise<void>((res, rej) => {
    v.onloadedmetadata = () => res();
    v.onerror = () => rej(new Error('Could not read video'));
    v.src = url;
  });
  const t = Math.min(atSeconds, Math.max(0, (v.duration || 1) - 0.1));
  await new Promise<void>((res) => {
    const done = () => { v.removeEventListener('seeked', done); res(); };
    v.addEventListener('seeked', done);
    v.currentTime = t;
    setTimeout(() => { v.removeEventListener('seeked', done); res(); }, 3000);
  });
  v.dataset.revokable = url;
  return v;
}

export function revokeVideo(v: HTMLVideoElement) {
  const url = v.dataset.revokable;
  try { v.removeAttribute('src'); v.load(); } catch { /* noop */ }
  if (url) URL.revokeObjectURL(url);
}

export type Drawable = HTMLImageElement | HTMLVideoElement;

export async function mediaDrawable(item: MediaItem): Promise<Drawable> {
  if (item.kind === 'photo') return loadImageFromBlob(item.blob);
  return videoFrameAt(item.blob, (item.clipStart ?? 0) + 0.6);
}

/** Cover-crop rectangles. */
export function coverRect(sw: number, sh: number, dw: number, dh: number) {
  const sr = sw / sh, dr = dw / dh;
  let sx = 0, sy = 0, sWid = sw, sHei = sh;
  if (sr > dr) { sWid = sh * dr; sx = (sw - sWid) / 2; }
  else { sHei = sw / dr; sy = (sh - sHei) / 2; }
  return { sx, sy, sWid, sHei };
}

export function applyGrade(ctx: CanvasRenderingContext2D, w: number, h: number, preset: StylePreset) {
  const imgH = h;
  // warmth tint
  if (preset.warmth !== 'rgba(255,255,255,0)') {
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle = preset.warmth;
    ctx.fillRect(0, 0, w, imgH);
    ctx.restore();
  }
  // lifted-blacks fade
  if (preset.fade > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = preset.fade * 0.5;
    ctx.fillStyle = '#f5efe4';
    ctx.fillRect(0, 0, w, imgH);
    ctx.restore();
  }
  // vignette
  if (preset.vignette > 0) {
    const g = ctx.createRadialGradient(w / 2, imgH / 2, Math.min(w, imgH) * 0.42, w / 2, imgH / 2, Math.max(w, imgH) * 0.78);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(12,8,4,${(preset.vignette * 0.62).toFixed(3)})`);
    ctx.save();
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, imgH);
    ctx.restore();
  }
  // letterbox bars (cinematic presets)
  if (preset.letterbox > 0) {
    const bar = Math.round(h * preset.letterbox * 0.5);
    ctx.save();
    ctx.fillStyle = '#0c0a09';
    ctx.fillRect(0, 0, w, bar);
    ctx.fillRect(0, h - bar, w, bar);
    ctx.restore();
  }
}

export function drawCover(
  ctx: CanvasRenderingContext2D, src: Drawable, sw: number, sh: number,
  dw: number, dh: number, preset: StylePreset, focusY = 0.5,
) {
  const { sx, sWid, sHei } = coverRect(sw, sh, dw, dh);
  const sy = Math.max(0, Math.min(sh - sHei, (sh - sHei) * focusY));
  ctx.save();
  ctx.filter = cssFilter(preset);
  ctx.drawImage(src, sx, sy, sWid, sHei, 0, 0, dw, dh);
  ctx.restore();
  applyGrade(ctx, dw, dh, preset);
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}

export function canvasBlob(c: HTMLCanvasElement, type = 'image/jpeg', q = 0.92): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Encode failed'))), type, q));
}

/** Instagram post: 4:5 (1080×1350) or 1:1 (1080×1080). */
export async function renderPost(item: MediaItem, preset: StylePreset, aspect: '4:5' | '1:1'): Promise<Blob> {
  const dw = 1080, dh = aspect === '4:5' ? 1350 : 1080;
  const [c, ctx] = canvas(dw, dh);
  const src = await mediaDrawable(item);
  const sw = (src as HTMLVideoElement).videoWidth || (src as HTMLImageElement).naturalWidth || item.width;
  const sh = (src as HTMLVideoElement).videoHeight || (src as HTMLImageElement).naturalHeight || item.height;
  drawCover(ctx, src, sw, sh, dw, dh, preset);
  if (src instanceof HTMLVideoElement) revokeVideo(src);
  return canvasBlob(c);
}

export interface StoryText { title: string; subtitle?: string; indexLabel?: string }

/** Story frame: 1080×1920 with minimal editorial text + gentle gradient. */
export async function renderStoryFrame(
  item: MediaItem, preset: StylePreset, text: StoryText, isCover = false,
): Promise<Blob> {
  const dw = 1080, dh = 1920;
  const [c, ctx] = canvas(dw, dh);
  const src = await mediaDrawable(item);
  const sw = (src as HTMLVideoElement).videoWidth || (src as HTMLImageElement).naturalWidth || item.width;
  const sh = (src as HTMLVideoElement).videoHeight || (src as HTMLImageElement).naturalHeight || item.height;
  drawCover(ctx, src, sw, sh, dw, dh, preset);
  if (src instanceof HTMLVideoElement) revokeVideo(src);

  const grad = ctx.createLinearGradient(0, dh * 0.62, 0, dh);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(10,7,4,0.62)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, dh * 0.62, dw, dh * 0.38);

  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.textAlign = 'left';
  const pad = 72;
  if (text.indexLabel) {
    ctx.font = '600 30px Inter, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,200,120,0.95)';
    ctx.fillText(text.indexLabel.toUpperCase(), pad, dh - 250);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
  }
  ctx.font = `${isCover ? '600' : '500'} 84px Fraunces, Georgia, serif`;
  wrapText(ctx, text.title, pad, dh - 140, dw - pad * 2, 96);
  if (text.subtitle) {
    ctx.font = '400 34px Inter, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.fillText(text.subtitle, pad, dh - 56);
  }
  ctx.restore();
  return canvasBlob(c);
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number) {
  const words = text.split(/\s+/);
  let line = '';
  let yy = y;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, yy);
      line = word;
      yy += lineH;
    } else line = test;
  }
  if (line) ctx.fillText(line, x, yy);
}

/** Carousel slide: 1080×1350 graded image. */
export async function renderCarouselSlide(item: MediaItem, preset: StylePreset): Promise<Blob> {
  return renderPost(item, preset, '4:5');
}
