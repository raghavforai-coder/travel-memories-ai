import { db, uid } from '../db';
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

export async function exportBackup(): Promise<void> {
  const [trips, media, creations] = await Promise.all([
    db.trips.toArray(), db.media.toArray(), db.creations.toArray(),
  ]);
  const backup: BackupFile = {
    app: 'travel-memories-ai',
    version: 1,
    exportedAt: new Date().toISOString(),
    trips,
    media: media.map(({ blob: _b, thumb: _t, ...rest }) => ({ ...rest, hasOriginal: true })),
    creations: creations.map(({ blob: _b, blobs: _bs, ...rest }) => ({ ...rest, hasFile: true })),
  };
  downloadBlob(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }), 'travel-memories-backup.json');
}

export async function importBackup(file: File): Promise<{ trips: number; media: number; creations: number }> {
  const text = await file.text();
  const parsed = JSON.parse(text) as BackupFile;
  if (parsed.app !== 'travel-memories-ai' || parsed.version !== 1) {
    throw new Error('That file is not a Travel Memories AI backup.');
  }
  let mediaCount = 0;
  await db.transaction('rw', db.trips, db.media, db.creations, async () => {
    for (const t of parsed.trips) await db.trips.put({ ...t, id: t.id || uid() });
    for (const m of parsed.media) {
      // Originals are not embedded in backups; create a metadata-only record
      // with an empty blob that the user can re-import originals into.
      const item = {
        ...m,
        blob: new Blob([], { type: m.mime }),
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
