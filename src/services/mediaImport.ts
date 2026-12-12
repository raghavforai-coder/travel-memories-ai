import { db, uid } from '../db';
import type { MediaItem, Orientation, Trip } from '../types';
import { analysePixels, buildAnalysis } from './analysis';
import { pickVideoWindow, markDuplicates } from './selection';

export interface ImportReport {
  added: MediaItem[];
  errors: { name: string; message: string }[];
  trip: Trip;
}

const IMAGE_RE = /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp)$/i;
const VIDEO_RE = /\.(mp4|mov|webm|m4v|ogv|3gp)$/i;

export function classifyFile(f: File): 'photo' | 'video' | null {
  if (f.type.startsWith('image/')) return 'photo';
  if (f.type.startsWith('video/')) return 'video';
  if (IMAGE_RE.test(f.name)) return 'photo';
  if (VIDEO_RE.test(f.name)) return 'video';
  return null;
}

export function flattenFiles(list: FileList | File[]): File[] {
  return Array.from(list).filter((f) => f.size > 0);
}

const yieldUI = () => new Promise<void>((r) => setTimeout(r, 0));

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  return [c, ctx];
}

function canvasToBlob(c: HTMLCanvasElement, type = 'image/jpeg', q = 0.82): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Thumbnail encode failed'))), type, q));
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('This image could not be decoded by your browser (HEIC needs Safari or a browser with HEIC support — try converting it to JPG).'));
    img.src = src;
  });
}

function loadVideo(src: string): Promise<HTMLVideoElement> {
  return new Promise((res, rej) => {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'metadata';
    v.onloadedmetadata = () => res(v);
    v.onerror = () => rej(new Error('This video format could not be read by your browser. MP4 (H.264), MOV, and WebM work best.'));
    v.src = src;
  });
}

function seekTo(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((res) => {
    const done = () => { v.removeEventListener('seeked', done); res(); };
    v.addEventListener('seeked', done);
    try { v.currentTime = t; } catch { res(); }
    setTimeout(() => { v.removeEventListener('seeked', done); res(); }, 2500);
  });
}

interface FaceDetectorLike {
  detect(source: CanvasImageSource): Promise<{ boundingBox: { width: number; height: number } }[]>;
}
async function detectFaces(source: CanvasImageSource): Promise<number> {
  try {
    const Ctor = (window as unknown as { FaceDetector?: new (o: object) => FaceDetectorLike }).FaceDetector;
    if (!Ctor) return 0;
    const det = new Ctor({ fastMode: true });
    const faces = await det.detect(source);
    return faces.length;
  } catch { return 0; }
}

type ExifOut = { takenAt?: number; gps?: { lat: number; lon: number } };

async function readExif(file: File): Promise<ExifOut> {
  try {
    const exifr = (await import('exifr')).default;
    const tags = await exifr.parse(file, { pick: ['DateTimeOriginal', 'CreateDate', 'latitude', 'longitude', 'GPSLatitude', 'GPSLongitude'] });
    const out: { takenAt?: number; gps?: { lat: number; lon: number } } = {};
    const d = tags?.DateTimeOriginal ?? tags?.CreateDate;
    if (d instanceof Date && !isNaN(d.getTime()) && d.getFullYear() >= 1990) out.takenAt = d.getTime();
    const lat = tags?.latitude ?? tags?.GPSLatitude;
    const lon = tags?.longitude ?? tags?.GPSLongitude;
    if (typeof lat === 'number' && typeof lon === 'number' && (lat !== 0 || lon !== 0)) out.gps = { lat, lon };
    return out;
  } catch { return {}; }
}

function orientationOf(w: number, h: number): Orientation {
  if (!w || !h) return 'landscape';
  const r = w / h;
  if (r > 1.08) return 'landscape';
  if (r < 0.92) return 'portrait';
  return 'square';
}

async function analyseImageFile(file: File, tripId: string, url: string): Promise<MediaItem> {
  const img = await loadImage(url);
  const W = img.naturalWidth, H = img.naturalHeight;
  // analysis canvas (320px wide)
  const aw = 320, ah = Math.max(2, Math.round((aw * H) / Math.max(1, W)));
  const [ac, actx] = canvas(aw, ah);
  actx.drawImage(img, 0, 0, aw, ah);
  const pixels = actx.getImageData(0, 0, aw, ah).data;
  const stats = analysePixels(pixels, aw, ah);
  const faces = await detectFaces(ac);
  const analysis = buildAnalysis(stats, faces);
  // thumbnail (480px)
  const tw = 480, th = Math.max(2, Math.round((tw * H) / Math.max(1, W)));
  const [tc, tctx] = canvas(tw, th);
  tctx.drawImage(img, 0, 0, tw, th);
  const thumb = await canvasToBlob(tc);
  const exif = await readExif(file).catch(() => ({}) as ExifOut);
  return {
    id: uid(), tripId, kind: 'photo', name: file.name, mime: file.type || 'image/jpeg',
    size: file.size, blob: file, thumb, width: W, height: H,
    orientation: orientationOf(W, H), takenAt: exif.takenAt, gps: exif.gps,
    analysis, createdAt: Date.now(),
  };
}

async function analyseVideoFile(file: File, tripId: string, url: string): Promise<MediaItem> {
  const v = await loadVideo(url);
  const duration = isFinite(v.duration) ? v.duration : 0;
  const W = v.videoWidth || 720, H = v.videoHeight || 1280;
  const fractions = duration > 1 ? [0.08, 0.25, 0.42, 0.58, 0.75, 0.9] : [0];
  const frameScores: { t: number; score: number }[] = [];
  let bestStats: ReturnType<typeof analysePixels> | null = null;
  let bestThumbCanvas: HTMLCanvasElement | null = null;
  let bestScore = -1;
  let firstAnalysis = null as ReturnType<typeof buildAnalysis> | null;

  for (const frac of fractions) {
    const t = Math.min(duration * frac, Math.max(0, duration - 0.05));
    await seekTo(v, t);
    if (!v.videoWidth) break;
    const aw = 320, ah = Math.max(2, Math.round((aw * v.videoHeight) / Math.max(1, v.videoWidth)));
    const [ac, actx] = canvas(aw, ah);
    try { actx.drawImage(v, 0, 0, aw, ah); } catch { break; }
    const stats = analysePixels(actx.getImageData(0, 0, aw, ah).data, aw, ah);
    const a = buildAnalysis(stats, 0);
    if (!firstAnalysis) firstAnalysis = a;
    frameScores.push({ t, score: a.score });
    if (a.score > bestScore) {
      bestScore = a.score; bestStats = stats;
      const [tc, tctx] = canvas(480, Math.max(2, Math.round((480 * v.videoHeight) / Math.max(1, v.videoWidth))));
      tctx.drawImage(v, 0, 0, tc.width, tc.height);
      bestThumbCanvas = tc;
    }
    await yieldUI();
  }
  const thumb = bestThumbCanvas ? await canvasToBlob(bestThumbCanvas) : await canvasToBlob(canvas(320, Math.round(320 * H / W))[0]);
  const analysis = firstAnalysis ?? buildAnalysis(bestStats ?? analysePixels(new Uint8ClampedArray(4), 1, 1), 0);
  if (bestStats) Object.assign(analysis, buildAnalysis(bestStats, 0));
  const win = pickVideoWindow(frameScores, duration, 5);
  const exif = await readExif(file).catch(() => ({}) as ExifOut);
  try { v.removeAttribute('src'); v.load(); } catch { /* noop */ }
  return {
    id: uid(), tripId, kind: 'video', name: file.name, mime: file.type || 'video/mp4',
    size: file.size, blob: file, thumb, width: W, height: H, duration,
    orientation: orientationOf(W, H), takenAt: exif.takenAt, gps: exif.gps,
    analysis, clipStart: win.start, clipDuration: win.dur, createdAt: Date.now(),
  };
}

/**
 * Import files into a trip: dedupe → analyse → score → persist.
 * One file URL at a time (no full-resolution pile-up in memory).
 */
export async function importFiles(
  trip: Trip,
  files: File[],
  onProgress: (p: { done: number; total: number; label: string }) => void,
  signal: { cancelled: boolean },
): Promise<ImportReport> {
  const errors: { name: string; message: string }[] = [];
  const added: MediaItem[] = [];
  const usable = files.filter((f) => {
    const k = classifyFile(f);
    if (!k) errors.push({ name: f.name, message: 'Unsupported file type — use JPG, PNG, WEBP, HEIC, MP4, MOV or WEBM.' });
    return !!k;
  });

  for (let i = 0; i < usable.length; i++) {
    if (signal.cancelled) break;
    const file = usable[i];
    onProgress({ done: i, total: usable.length, label: `Analysing ${file.name}` });
    const url = URL.createObjectURL(file);
    try {
      const item = classifyFile(file) === 'video'
        ? await analyseVideoFile(file, trip.id, url)
        : await analyseImageFile(file, trip.id, url);
      await db.media.put(item);
      added.push(item);
    } catch (e) {
      errors.push({ name: file.name, message: e instanceof Error ? e.message : 'Could not process this file.' });
    } finally {
      URL.revokeObjectURL(url);
    }
    await yieldUI();
  }

  // duplicate marking across the whole trip
  if (added.length) {
    const all = await db.media.where('tripId').equals(trip.id).toArray();
    const dups = markDuplicates(all);
    for (const m of all) {
      const keeper = dups.get(m.id);
      const next = keeper ? keeper : undefined;
      if (m.isDuplicateOf !== next) await db.media.update(m.id, { isDuplicateOf: next });
      const local = added.find((x) => x.id === m.id);
      if (local) local.isDuplicateOf = next;
    }
  }
  onProgress({ done: usable.length, total: usable.length, label: 'Analysis complete' });
  return { added, errors, trip };
}

export async function createTrip(name: string, style: Trip['style'], locationLabel?: string): Promise<Trip> {
  const now = Date.now();
  const trip: Trip = {
    id: uid(), name: name.trim() || 'Untitled trip', style,
    locationLabel: locationLabel?.trim() || undefined,
    createdAt: now, updatedAt: now,
  };
  await db.trips.put(trip);
  return trip;
}
