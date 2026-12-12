import { db, getSettings, uid } from '../db';
import type { Creation, MediaItem, Trip } from '../types';
import { downloadBlob } from './exporter';

/**
 * Project backup = portable JSON of trips + media metadata + creation
 * metadata (NOT the media binaries — those never leave the device in a way
 * that risks accidental exposure, and a metadata backup is small/shareable).
 * The UI states this clearly. Restoring a backup recreates the project
 * structure so originals can be re-imported.
 */
export interface BackupFile {
  app: 'travel-memories-ai';
  version: 1;
  exportedAt: string;
  trips: Omit<Trip, never>[];
  media: Array<Omit<MediaItem, 'blob' | 'thumb'> & { hasOriginal: boolean }>;
  creations: Array<Omit<Creation, 'blob' | 'blobs'> & { hasFile: boolean }>;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Validate + sanitise an untrusted backup BEFORE anything touches the DB.
 * Throws on structural problems; drops individual malformed records.
 * Pure — unit-tested.
 */
export function validateBackupData(data: unknown): { trips: Trip[]; media: Array<Record<string, unknown>>; creations: Array<Record<string, unknown>> } {
  if (!isObj(data)) throw new Error('That file is not a Travel Memories AI backup.');
  if (data.app !== 'travel-memories-ai' || data.version !== 1) {
    throw new Error('That file is not a Travel Memories AI backup (wrong app or version).');
  }
  if (!Array.isArray(data.trips) || !Array.isArray(data.media) || !Array.isArray(data.creations)) {
    throw new Error('Backup is missing its trips/media/creations lists — the file may be corrupt.');
  }
  if (data.trips.length > 500 || data.media.length > 20000 || data.creations.length > 5000) {
    throw new Error('Backup contains an implausible number of records — refusing to import it.');
  }
  const trips: Trip[] = [];
  for (const t of data.trips) {
    if (!isObj(t) || typeof t.id !== 'string' || !t.id || typeof t.name !== 'string') continue;
    trips.push({
      id: t.id,
      name: t.name.slice(0, 200),
      style: (['auto', 'cinematic', 'natural', 'luxury', 'mountain', 'minimal', 'editorial', 'nostalgic'].includes(String(t.style)) ? t.style : 'auto') as Trip['style'],
      createdAt: isNum(t.createdAt) ? t.createdAt : Date.now(),
      updatedAt: isNum(t.updatedAt) ? t.updatedAt : Date.now(),
      ...(typeof t.locationLabel === 'string' ? { locationLabel: t.locationLabel.slice(0, 120) } : {}),
      ...(typeof t.templateId === 'string' ? { templateId: t.templateId } : {}),
    } as Trip);
  }
  const tripIds = new Set(trips.map((t) => t.id));
  const media: Array<Record<string, unknown>> = [];
  for (const m of data.media) {
    if (!isObj(m) || typeof m.id !== 'string' || !m.id) continue;
    if (typeof m.tripId !== 'string' || !tripIds.has(m.tripId)) continue;
    if (m.kind !== 'photo' && m.kind !== 'video') continue;
    if (typeof m.mime !== 'string' || m.mime.length > 80) continue;
    if (!isNum(m.size) || m.size < 0 || m.size > 20 * 1024 * 1024 * 1024) continue;
    if (!isNum(m.width) || !isNum(m.height)) continue;
    media.push(m);
  }
  const creations: Array<Record<string, unknown>> = [];
  for (const c of data.creations) {
    if (!isObj(c) || typeof c.id !== 'string' || !c.id) continue;
    if (typeof c.tripId !== 'string' || !tripIds.has(c.tripId)) continue;
    creations.push(c);
  }
  return { trips, media, creations };
}

export async function exportBackup(): Promise<void> {
  const [trips, media, creations, settings] = await Promise.all([
    db.trips.toArray(), db.media.toArray(), db.creations.toArray(), getSettings(),
  ]);
  const stripGps = settings.keepGps === false;
  const backup: BackupFile = {
    app: 'travel-memories-ai',
    version: 1,
    exportedAt: new Date().toISOString(),
    trips,
    media: media.map(({ blob: _b, thumb: _t, gps, ...rest }) => ({
      ...rest,
      ...(stripGps ? {} : gps ? { gps } : {}),
      hasOriginal: true,
    })),
    creations: creations.map(({ blob: _b, blobs: _bs, ...rest }) => ({ ...rest, hasFile: true })),
  };
  downloadBlob(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }), 'travel-memories-backup.json');
}

export async function importBackup(file: File): Promise<{ trips: number; media: number; creations: number }> {
  if (file.size > 50 * 1024 * 1024) throw new Error('Backup file is too large (>50 MB) — refusing to import.');
  const text = await file.text();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON — it is not a Travel Memories AI backup.');
  }
  const parsed = validateBackupData(raw);
  let mediaCount = 0;
  await db.transaction('rw', db.trips, db.media, db.creations, async () => {
    for (const t of parsed.trips) await db.trips.put({ ...t, id: t.id || uid() });
    for (const m of parsed.media) {
      // Originals are not embedded in backups; create a metadata-only record
      // with an empty blob that the user can re-import originals into.
      const item = {
        ...m,
        blob: new Blob([], { type: String(m.mime) }),
        thumb: new Blob([], { type: 'image/jpeg' }),
      } as MediaItem;
      await db.media.put(item);
      mediaCount++;
    }
    for (const c of parsed.creations) {
      await db.creations.put({ ...c, status: 'failed', error: 'Metadata restored from backup — re-import media and regenerate to recreate the file.' } as Creation);
    }
  });
  return { trips: parsed.trips.length, media: mediaCount, creations: parsed.creations.length };
}
