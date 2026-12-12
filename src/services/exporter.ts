import JSZip from 'jszip';
import type { Creation } from '../types';
import { db } from '../db';

export function safeName(name: string): string {
  return name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'travel-memory';
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function shareBlob(blob: Blob, filename: string, title: string): Promise<boolean> {
  const file = new File([blob], filename, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: object) => boolean };
  if (nav.canShare && nav.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return true;
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return true;
      return false;
    }
  }
  return false;
}

const extFor = (mime: string, fallback: string) =>
  mime.includes('png') ? 'png' : mime.includes('jpeg') ? 'jpg' : mime.includes('mp4') ? 'mp4' : mime.includes('webm') ? 'webm' : fallback;

/** Zip every ready creation of a trip (reels + posts + carousel + stories + captions). */
export async function downloadTripZip(tripId: string, tripName: string): Promise<void> {
  const creations = (await db.creations.where('tripId').equals(tripId).toArray())
    .filter((c) => c.status === 'ready');
  if (!creations.length) throw new Error('No finished creations to download yet.');
  const zip = new JSZip();
  const root = zip.folder(safeName(tripName))!;
  const captions: string[] = [];
  for (const c of creations) {
    const base = safeName(c.title);
    if (c.blob) root.file(`${base}.${extFor(c.mime, 'bin')}`, c.blob);
    if (c.blobs) c.blobs.forEach((b, i) => root.file(`${base}-slide-${i + 1}.${extFor(c.mime, 'jpg')}`, b));
    captions.push(`=== ${c.title} ===\n${c.caption}\n\n${c.hashtags.map((h) => `#${h}`).join(' ')}\n`);
  }
  root.file('captions.txt', captions.join('\n'));
  const blob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(blob, `${safeName(tripName)}-instagram-kit.zip`);
}

export function creationFilename(c: Creation): string {
  const base = safeName(c.title);
  if (c.kind.startsWith('reel')) return `${base}.${extFor(c.mime, 'webm')}`;
  return `${base}.${extFor(c.mime, 'jpg')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
