import Dexie, { type Table } from 'dexie';
import type { AppSettings, Creation, MediaItem, Trip } from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'singleton',
  defaultStyle: 'auto',
  defaultTemplate: 'auto',
  reelWidth: 1080,
  reelFps: 30,
  exportQuality: 'high',
  musicVolume: 0.8,
  musicMode: 'auto',
  keepGps: true,
  originalAudio: true,
  reduceMotion: false,
  autoGenerate: true,
};

class TravelDB extends Dexie {
  trips!: Table<Trip, string>;
  media!: Table<MediaItem, string>;
  creations!: Table<Creation, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('travel-memories-ai');
    this.version(1).stores({
      trips: 'id, createdAt',
      media: 'id, tripId, kind, createdAt',
      creations: 'id, tripId, kind, createdAt',
      settings: 'id',
    });
  }
}

export const db = new TravelDB();

export const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export async function getSettings(): Promise<AppSettings> {
  const found = await db.settings.get('singleton');
  if (!found) {
    await db.settings.put(DEFAULT_SETTINGS);
    return DEFAULT_SETTINGS;
  }
  const merged = { ...DEFAULT_SETTINGS, ...found };
  // One-time quality upgrade: installs created with the old 720p default
  // (and otherwise untouched settings) move up to full 1080×1920.
  const looksLikeOldDefaults =
    found.reelWidth === 720 && found.reelFps === 30 && found.musicVolume === 0.8 &&
    found.defaultStyle === 'auto' && found.autoGenerate === true;
  if (looksLikeOldDefaults && !found.musicMode) {
    merged.reelWidth = 1080;
    await db.settings.put(merged);
  }
  return merged;
}

export async function saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const cur = await getSettings();
  const next = { ...cur, ...patch };
  await db.settings.put(next);
  return next;
}

export async function deleteTripCascade(tripId: string): Promise<void> {
  await db.transaction('rw', db.trips, db.media, db.creations, async () => {
    await db.media.where('tripId').equals(tripId).delete();
    await db.creations.where('tripId').equals(tripId).delete();
    await db.trips.delete(tripId);
  });
}

export async function clearAllData(): Promise<void> {
  await db.transaction('rw', db.trips, db.media, db.creations, db.settings, async () => {
    await db.media.clear();
    await db.creations.clear();
    await db.trips.clear();
    await db.settings.put(DEFAULT_SETTINGS);
  });
}

/**
 * Approximate local storage usage from stored blobs.
 * Uses navigator.storage.estimate() when available (includes DB + cache),
 * falling back to summing blob sizes.
 */
export async function storageUsage(): Promise<{ used: number; quota: number }> {
  try {
    const est = await navigator.storage?.estimate();
    if (est && typeof est.usage === 'number') return { used: est.usage, quota: est.quota ?? 0 };
  } catch { /* fall through */ }
  const [media, creations] = await Promise.all([
    db.media.toArray(), db.creations.toArray(),
  ]);
  let used = 0;
  for (const m of media) used += m.blob.size + (m.thumb?.size ?? 0);
  for (const c of creations) {
    if (c.blob) used += c.blob.size;
    if (c.blobs) for (const b of c.blobs) used += b.size;
  }
  return { used, quota: 0 };
}

export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch { /* unsupported */ }
  return false;
}
