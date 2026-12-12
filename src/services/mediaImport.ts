import { db, getSettings, uid } from '../db';
import type { MediaItem, Orientation, Trip } from '../types';
import { analysePixels, buildAnalysis } from './analysis';
import { pickVideoWindow, markDuplicates, assignMemoryScores } from './selection';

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

/**
 * Real content sniffing (magic bytes) — extension/MIME alone can lie.
 * Pure + unit-tested. Returns null when no known signature matches.
 */
export function sniffKind(b: Uint8Array): 'photo' | 'video' | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'photo'; // JPEG
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'photo'; // PNG
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'photo';
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBM') return 'video';
  if (b.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'photo';
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video'; // Matroska/WebM
  // ISO-BMFF: [size:4]['ftyp':4][major-brand:4][minor:4][compatible…]
  if (b.length >= 12 && ascii(4, 8) === 'ftyp') {
    const majorPlusCompat = ascii(8, Math.min(32, b.length));
    if (/heic|heix|hevc|mif1|msf1|avif/.test(majorPlusCompat)) return 'photo';
    return 'video'; // mp4/mov family (isom, mp41, qt  , avc1…)
  }
  return null;
}

/** Seek with one retry if the browser didn't land near the target time. */
function seekTo(v: HTMLVideoElement, t: number): Promise<void> {
  const attempt = () => new Promise<void>((res) => {
    let settled = false;
    const done = () => { if (!settled) { settled = true; v.removeEventListener('seeked', done); res(); } };
    v.addEventListener('seeked', done);
    try { v.currentTime = t; } catch { done(); return; }
    setTimeout(done, 1800);
  });
  return attempt().then(async () => {
    if (Math.abs((v.currentTime || 0) - t) > 0.75 && v.readyState >= 1) {
      await attempt();
    }
  });
}

interface FaceDetectorLike {
  detect(source: CanvasImageSource): Promise<{ boundingBox: { width: number; height: number } }[]>;
}
/** Face count + total face-area share of the frame (bigger = closer portrait/group moment). */
async function detectFaces(source: HTMLCanvasElement): Promise<{ count: number; areaShare: number }> {
  try {
    const Ctor = (window as unknown as { FaceDetector?: new (o: object) => FaceDetectorLike }).FaceDetector;
    if (!Ctor) return { count: 0, areaShare: 0 };
    const det = new Ctor({ fastMode: true });
    const faces = await det.detect(source);
    const total = source.width * source.height || 1;
    const area = faces.reduce((s, f) => s + f.boundingBox.width * f.boundingBox.height, 0);
    return { count: faces.length, areaShare: Math.min(1, area / total) };
  } catch { return { count: 0, areaShare: 0 }; }
}

/**
 * Per-second audio loudness (relative 0–1) for a video blob, decoded locally.
 * Guarded to smaller files; returns [] when unavailable (silent/unsupported).
 */
async function audioEnergyPerSecond(blob: Blob): Promise<number[]> {
  try {
    const OC = window.OfflineAudioContext || (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
    if (!OC) return [];
    const ctx = new OC(1, 44100, 44100);
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const ch = buf.getChannelData(0);
    const sr = buf.sampleRate;
    const secs = Math.floor(buf.duration);
    const rms: number[] = [];
    let max = 0;
    for (let s = 0; s < secs; s++) {
      let sum = 0, n = 0;
      const from = Math.floor(s * sr), to = Math.min(ch.length, (s + 1) * sr);
      for (let i = from; i < to; i += 16) { sum += ch[i] * ch[i]; n++; }
      const v = n ? Math.sqrt(sum / n) : 0;
      rms.push(v);
      if (v > max) max = v;
    }
    return max > 0 ? rms.map((v) => Math.min(1, v / max)) : rms;
  } catch { return []; }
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

async function analyseImageFile(file: File, tripId: string, url: string, keepGps = true): Promise<MediaItem> {
  const img = await loadImage(url);
  const W = img.naturalWidth, H = img.naturalHeight;
  // analysis canvas (320px wide)
  const aw = 320, ah = Math.max(2, Math.round((aw * H) / Math.max(1, W)));
  const [ac, actx] = canvas(aw, ah);
  actx.drawImage(img, 0, 0, aw, ah);
  const pixels = actx.getImageData(0, 0, aw, ah).data;
  const stats = analysePixels(pixels, aw, ah);
  const fd = await detectFaces(ac);
  const analysis = buildAnalysis(stats, fd.count, fd.areaShare);
  // thumbnail (480px)
  const tw = 480, th = Math.max(2, Math.round((tw * H) / Math.max(1, W)));
  const [tc, tctx] = canvas(tw, th);
  tctx.drawImage(img, 0, 0, tw, th);
  const thumb = await canvasToBlob(tc);
  const exif = await readExif(file).catch(() => ({}) as ExifOut);
  if (!keepGps) delete exif.gps; // privacy policy: never stored or exported
  return {
    id: uid(), tripId, kind: 'photo', name: file.name, mime: file.type || 'image/jpeg',
    size: file.size, blob: file, thumb, width: W, height: H,
    orientation: orientationOf(W, H), takenAt: exif.takenAt, gps: exif.gps,
    analysis, createdAt: Date.now(),
  };
}

async function analyseVideoFile(file: File, tripId: string, url: string, keepGps = true): Promise<MediaItem> {
  const v = await loadVideo(url);
  const duration = isFinite(v.duration) ? v.duration : 0;
  const W = v.videoWidth || 720, H = v.videoHeight || 1280;
  // Adaptive sampling: ~1 frame per 1.5s (6–24 frames) so interesting
  // moments between sparse samples aren't missed on longer clips.
  const sampleCount = duration > 1 ? Math.min(24, Math.max(6, Math.round(duration / 1.5))) : 1;
  const audioEnergy = file.size <= 80 * 1024 * 1024 ? await audioEnergyPerSecond(file).catch(() => [] as number[]) : [];
  const audioAt = (t: number) => {
    if (!audioEnergy.length) return 0;
    const i = Math.max(0, Math.min(audioEnergy.length - 1, Math.floor(t)));
    return audioEnergy[i] ?? 0;
  };
  const frameScores: { t: number; score: number; motion: number; audio: number }[] = [];
  let bestStats: ReturnType<typeof analysePixels> | null = null;
  let bestThumbCanvas: HTMLCanvasElement | null = null;
  let bestScore = -1;
  let firstAnalysis = null as ReturnType<typeof buildAnalysis> | null;
  let prevGray: number[] | null = null;

  for (let sIdx = 0; sIdx < sampleCount; sIdx++) {
    const frac = sampleCount === 1 ? 0 : 0.04 + (0.92 * sIdx) / Math.max(1, sampleCount - 1);
    const t = Math.min(duration * frac, Math.max(0, duration - 0.05));
    await seekTo(v, t);
    if (!v.videoWidth) break;
    const aw = 320, ah = Math.max(2, Math.round((aw * v.videoHeight) / Math.max(1, v.videoWidth)));
    const [ac, actx] = canvas(aw, ah);
    try { actx.drawImage(v, 0, 0, aw, ah); } catch { break; }
    const stats = analysePixels(actx.getImageData(0, 0, aw, ah).data, aw, ah);
    const a = buildAnalysis(stats, 0);
    if (!firstAnalysis) firstAnalysis = a;
    // Motion energy: mean absolute luminance change vs previous sample.
    let motion = 0;
    if (prevGray && prevGray.length === stats.gray.length) {
      let sum = 0;
      for (let i = 0; i < stats.gray.length; i += 7) sum += Math.abs(stats.gray[i] - prevGray[i]);
      motion = Math.min(1, (sum / Math.max(1, Math.floor(stats.gray.length / 7))) / 22);
    }
    prevGray = stats.gray;
    frameScores.push({ t, score: a.score, motion, audio: audioAt(t) });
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
  analysis.motion = frameScores.reduce((mx, f) => Math.max(mx, f.motion), 0);
  analysis.audioEnergy = frameScores.reduce((mx, f) => Math.max(mx, f.audio), 0);
  const win = pickVideoWindow(frameScores, duration, 5);
  const exif = await readExif(file).catch(() => ({}) as ExifOut);
  if (!keepGps) delete exif.gps; // privacy policy: never stored or exported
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
  const keepGps = (await getSettings()).keepGps !== false;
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
      // Content validation: read the header bytes and confirm the file is
      // really the photo/video its name/MIME claims (rejects corrupt/renamed files clearly).
      const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
      const sniffed = sniffKind(head);
      if (head.length >= 8 && !sniffed) {
        throw new Error('This file does not look like a valid photo/video (contents could not be verified). It may be corrupt or in an unsupported format.');
      }
      if (sniffed && sniffed !== classifyFile(file)) {
        throw new Error(`This file's contents look like a ${sniffed === 'photo' ? 'photo' : 'video'}, not a ${classifyFile(file) === 'photo' ? 'photo' : 'video'} — it may be renamed or corrupt.`);
      }
      const item = classifyFile(file) === 'video'
        ? await analyseVideoFile(file, trip.id, url, keepGps)
        : await analyseImageFile(file, trip.id, url, keepGps);
      await db.media.put(item);
      added.push(item);
    } catch (e) {
      errors.push({ name: file.name, message: e instanceof Error ? e.message : 'Could not process this file.' });
    } finally {
      URL.revokeObjectURL(url);
    }
    await yieldUI();
  }

  // duplicate marking + corpus-level memory scoring across the whole trip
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
    const rescored = assignMemoryScores(all);
    for (const m of rescored) {
      await db.media.update(m.id, { analysis: m.analysis });
      const local = added.find((x) => x.id === m.id);
      if (local) local.analysis = m.analysis;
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
