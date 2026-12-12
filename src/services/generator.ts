import { db, uid } from '../db';
import type { AppSettings, Creation, CreationKind, MediaItem, Trip } from '../types';
import { presetFor, resolvedStyleId } from './grade';
import { selectDiverse, sequenceForStory } from './selection';
import { generateCaptions } from './caption';
import { renderPost, renderCarouselSlide, renderStoryFrame } from './imageStudio';
import { allocateDurations, renderReel, type ReelSegment } from './reelRenderer';
import { formatTripDate } from './caption';

export interface KitProgress {
  phase: string;
  fraction: number; // 0–1 overall
  detail?: string;
}

export interface KitOptions {
  music?: Blob | null;
  signal: { cancelled: boolean };
  onProgress: (p: KitProgress) => void;
  kinds?: CreationKind[]; // default: full kit
}

/**
 * The automatic workflow: analysed trip → reels, carousel, posts, stories.
 * Every output is a real rendered file stored in IndexedDB.
 */
export async function generateKit(trip: Trip, allMedia: MediaItem[], settings: AppSettings, opts: KitOptions): Promise<Creation[]> {
  const { signal, onProgress } = opts;
  const kinds = opts.kinds ?? ['reel-15', 'reel-30', 'reel-60', 'carousel', 'post', 'story-set'];
  const usable = allMedia.filter((m) => m.analysis && !m.isDuplicateOf);
  if (!usable.length) throw new Error('Add and analyse some photos or videos first — then I’ll build your kit automatically.');

  const styleId = resolvedStyleId(trip.style, usable);
  const preset = presetFor(trip.style, usable);
  const captions = generateCaptions(trip, usable, trip.name.length);
  const dateLabel = formatTripDate(trip, usable);
  const created: Creation[] = [];

  const save = async (c: Creation) => { await db.creations.put(c); created.push(c); };
  const checkCancelled = () => { if (signal.cancelled) throw new DOMException('Cancelled', 'AbortError'); };
  const totalSteps = kinds.length;
  let stepDone = 0;
  const stepProgress = (phase: string, frac: number, detail?: string) =>
    onProgress({ phase, fraction: (stepDone + frac) / totalSteps, detail });

  const storyPicks = sequenceForStory(selectDiverse(usable, 14));

  for (const kind of kinds) {
    checkCancelled();
    try {
      if (kind.startsWith('reel')) {
        const seconds = kind === 'reel-15' ? 15 : kind === 'reel-30' ? 30 : 60;
        const count = kind === 'reel-15' ? 6 : kind === 'reel-30' ? 10 : 16;
        const picks = sequenceForStory(selectDiverse(usable, count));
        const durations = allocateDurations(picks, seconds);
        const segments: ReelSegment[] = picks.map((item, i) => ({ item, seconds: durations[i] }));
        stepProgress(`Rendering your ${seconds}-second reel`, 0.02, 'Cinematic grade · Ken Burns motion · crossfades');
        const { blob, mime } = await renderReel({
          trip, segments, preset,
          width: settings.reelWidth, fps: settings.reelFps,
          music: opts.music ?? null, musicVolume: settings.musicVolume,
          signal,
          onProgress: (f, label) => stepProgress(`Rendering your ${seconds}-second reel`, 0.05 + f * 0.9, label),
        });
        const cap = captions[seconds === 15 ? 0 : seconds === 30 ? 1 : 3];
        await save({
          id: uid(), tripId: trip.id, kind, title: `${trip.name} — ${seconds}s Reel`,
          mediaIds: picks.map((p) => p.id), blob, mime, width: settings.reelWidth,
          height: Math.round(settings.reelWidth * 16 / 9), duration: seconds,
          caption: cap.caption, hashtags: cap.hashtags, style: styleId,
          hasMusic: !!opts.music, createdAt: Date.now(), status: 'ready',
        });
      } else if (kind === 'carousel') {
        const count = usable.length >= 10 ? 10 : usable.length >= 8 ? 8 : usable.length >= 5 ? 5 : Math.max(2, usable.length);
        const picks = sequenceForStory(selectDiverse(usable, count));
        stepProgress('Building your carousel', 0.1, `${count} strongest frames, cover first`);
        const blobs: Blob[] = [];
        for (let i = 0; i < picks.length; i++) {
          checkCancelled();
          blobs.push(await renderCarouselSlide(picks[i], preset));
          stepProgress('Building your carousel', 0.15 + (i / picks.length) * 0.8, `Slide ${i + 1} of ${picks.length}`);
        }
        const cap = captions[2];
        await save({
          id: uid(), tripId: trip.id, kind, title: `${trip.name} — Carousel (${count})`,
          mediaIds: picks.map((p) => p.id), blobs, mime: 'image/jpeg', width: 1080, height: 1350,
          caption: cap.caption, hashtags: cap.hashtags, style: styleId,
          hasMusic: false, createdAt: Date.now(), status: 'ready',
        });
      } else if (kind === 'post') {
        const picks = selectDiverse(usable, 3);
        stepProgress('Creating your posts', 0.1, '4:5 portrait + 1:1 square editions');
        const allBlobs: Blob[] = [];
        const allIds: string[] = [];
        // best shot as 4:5 and 1:1; next two as 4:5
        const jobs: { item: MediaItem; aspect: '4:5' | '1:1' }[] = [
          { item: picks[0], aspect: '4:5' },
          ...(picks[1] ? [{ item: picks[1], aspect: '4:5' as const }] : []),
          ...(picks[2] ? [{ item: picks[2], aspect: '4:5' as const }] : []),
          { item: picks[0], aspect: '1:1' },
        ];
        for (let i = 0; i < jobs.length; i++) {
          checkCancelled();
          allBlobs.push(await renderPost(jobs[i].item, preset, jobs[i].aspect));
          allIds.push(jobs[i].item.id);
          stepProgress('Creating your posts', 0.2 + (i / jobs.length) * 0.75, `Post ${i + 1} of ${jobs.length}`);
        }
        const cap = captions[0];
        await save({
          id: uid(), tripId: trip.id, kind: 'post', title: `${trip.name} — Posts`,
          mediaIds: allIds, blobs: allBlobs, mime: 'image/jpeg',
          width: 1080, height: 1350,
          caption: cap.caption, hashtags: cap.hashtags, style: styleId,
          hasMusic: false, createdAt: Date.now(), status: 'ready',
        });
      } else if (kind === 'story-set') {
        const count = Math.min(6, Math.max(4, Math.min(usable.length, 5)));
        const picks = sequenceForStory(selectDiverse(usable, count));
        stepProgress('Designing your stories', 0.1, `${picks.length} frames, 9:16 editorial`);
        const blobs: Blob[] = [];
        for (let i = 0; i < picks.length; i++) {
          checkCancelled();
          blobs.push(await renderStoryFrame(picks[i], preset, {
            title: i === 0 ? trip.name : (trip.locationLabel || trip.name),
            subtitle: [dateLabel, picks.length > 1 ? `${i + 1} / ${picks.length}` : null].filter(Boolean).join('  ·  ') || undefined,
            indexLabel: i === 0 ? 'Travel Memories' : undefined,
          }, i === 0));
          stepProgress('Designing your stories', 0.2 + (i / picks.length) * 0.75, `Frame ${i + 1} of ${picks.length}`);
        }
        await save({
          id: uid(), tripId: trip.id, kind: 'story-set', title: `${trip.name} — Stories`,
          mediaIds: picks.map((p) => p.id), blobs, mime: 'image/jpeg', width: 1080, height: 1920,
          caption: captions[1].caption, hashtags: captions[1].hashtags, style: styleId,
          hasMusic: false, createdAt: Date.now(), status: 'ready',
        });
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') throw e;
      await save({
        id: uid(), tripId: trip.id, kind, title: `${trip.name} — ${kind}`,
        mediaIds: [], mime: '', width: 0, height: 0,
        caption: '', hashtags: [], style: styleId, hasMusic: false,
        createdAt: Date.now(), status: 'failed',
        error: e instanceof Error ? e.message : 'Rendering failed on this device.',
      });
    }
    stepDone++;
    onProgress({ phase: 'Creation complete', fraction: stepDone / totalSteps, detail: kinds[stepDone] });
  }

  await db.trips.update(trip.id, { resolvedStyle: styleId, updatedAt: Date.now() });
  return created;
}
