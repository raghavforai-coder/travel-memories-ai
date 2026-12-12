import { db, uid } from '../db';
import type { AppSettings, Creation, CreationKind, MediaItem, Trip } from '../types';
import { presetFor, resolvedStyleId } from './grade';
import { planKitMedia, sequenceStoryArc } from './selection';
import { generateCaptions } from './caption';
import { renderPost, renderCarouselSlide, renderStoryFrame } from './imageStudio';
import { allocateTemplateDurations, renderReel, type ReelSegment } from './reelRenderer';
import { resolveTemplate, templatePreset, TEMPLATE_MAP, type ReelTemplate } from './templates';
import { generateMusicBuffer } from './musicGen';
import { formatTripDate } from './caption';

export interface KitProgress {
  phase: string;
  fraction: number; // 0–1 overall
  detail?: string;
}

export interface KitOptions {
  music?: Blob | null;
  /** per-run music override; falls back to Settings */
  musicMode?: import('../types').MusicMode;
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
  // Reel template: explicit choice on the trip wins; otherwise the studio
  // analyses the trip and picks the best-fitting motion-design template.
  const pick = resolveTemplate(trip.templateId, usable);
  const tpl = pick.template;
  const explicitTpl: ReelTemplate | null =
    trip.templateId && trip.templateId !== 'auto' && TEMPLATE_MAP[trip.templateId] ? tpl : null;
  // Auto mode showcases variety: the 30s reel uses the runner-up template so
  // the user gets two distinct edits to choose from; explicit choice applies to all.
  const rankedTpls = [...pick.scores].sort((a, b) => b.score - a.score).map((s) => TEMPLATE_MAP[s.id]).filter(Boolean);
  // Auto mode: each length gets a DIFFERENT top-ranked template (three
  // genuinely distinct concepts to choose from, not one edit resized).
  const reelTplFor = (kind: CreationKind): ReelTemplate =>
    explicitTpl ??
    (kind === 'reel-30' ? (rankedTpls[1] ?? tpl)
      : kind === 'reel-60' ? (rankedTpls[2] ?? rankedTpls[1] ?? tpl)
      : tpl);
  // Segregated, non-repeating media plan across all formats.
  const plan = planKitMedia(usable);
  const musicBufferCache = new Map<string, AudioBuffer>();
  const musicFor = async (seconds: number, forTpl: ReelTemplate): Promise<{ buffer: AudioBuffer | null; source: 'generated' | 'custom' | 'none' }> => {
    if (opts.music) return { buffer: null, source: 'custom' };
    if ((opts.musicMode ?? settings.musicMode) === 'none') return { buffer: null, source: 'none' };
    const key = `${forTpl.musicMood}:${seconds}`;
    let buf = musicBufferCache.get(key) ?? null;
    if (!buf) {
      buf = await generateMusicBuffer(forTpl.musicMood, seconds);
      if (buf) musicBufferCache.set(key, buf);
    }
    return { buffer: buf, source: buf ? 'generated' : 'none' };
  };
  const captions = generateCaptions(trip, usable, trip.name.length);
  const dateLabel = formatTripDate(trip, usable);
  const created: Creation[] = [];

  const save = async (c: Creation) => { await db.creations.put(c); created.push(c); };
  const checkCancelled = () => { if (signal.cancelled) throw new DOMException('Cancelled', 'AbortError'); };
  const totalSteps = kinds.length;
  let stepDone = 0;
  const stepProgress = (phase: string, frac: number, detail?: string) =>
    onProgress({ phase, fraction: (stepDone + frac) / totalSteps, detail });

  void preset;

  for (const kind of kinds) {
    checkCancelled();
    try {
      if (kind.startsWith('reel')) {
        const seconds = kind === 'reel-15' ? 15 : kind === 'reel-30' ? 30 : 60;
        const rTpl = reelTplFor(kind);
        const planned = kind === 'reel-15' ? plan.reel15 : kind === 'reel-30' ? plan.reel30 : plan.reel60;
        const picks = sequenceStoryArc(planned);
        const durations = allocateTemplateDurations(picks, seconds, rTpl);
        const segments: ReelSegment[] = picks.map((item, i) => ({ item, seconds: durations[i] }));
        const mus = await musicFor(seconds, rTpl);
        stepProgress(`Rendering your ${seconds}-second reel`, 0.02, `${rTpl.name} template · ${rTpl.motionLabel} · ${mus.source === 'generated' ? `${rTpl.musicMood} soundtrack composed for this trip` : mus.source === 'custom' ? 'your soundtrack' : 'no music'}`);
        const hookText = rTpl.titleStyle === 'bold' || rTpl.titleStyle === 'serif' ? captions[0].caption : undefined;
        const { blob, mime } = await renderReel({
          trip, segments, preset: templatePreset(rTpl), template: rTpl, hookText,
          width: settings.reelWidth, fps: settings.reelFps, exportQuality: settings.exportQuality,
          music: mus.source === 'custom' ? (opts.music ?? null) : null,
          musicBuffer: mus.buffer, musicVolume: settings.musicVolume,
          originalAudio: settings.originalAudio !== false,
          signal,
          onProgress: (f, label) => stepProgress(`Rendering your ${seconds}-second reel`, 0.05 + f * 0.9, label),
        });
        const cap = captions[seconds === 15 ? 0 : seconds === 30 ? 1 : 3];
        await save({
          id: uid(), tripId: trip.id, kind, title: `${trip.name} — ${seconds}s · ${rTpl.name} Reel`,
          mediaIds: picks.map((p) => p.id), blob, mime, width: settings.reelWidth,
          height: Math.round(settings.reelWidth * 16 / 9), duration: seconds,
          caption: cap.caption, hashtags: cap.hashtags, style: styleId,
          templateId: rTpl.id,
          recipe: {
            templateId: rTpl.id,
            musicMode: mus.source === 'generated' ? 'auto' : mus.source === 'custom' ? 'custom' : 'none',
            segments: picks.map((p, i) => ({ mediaId: p.id, seconds: durations[i] })),
          },
          musicSource: mus.source,
          hasMusic: mus.source !== 'none', createdAt: Date.now(), status: 'ready',
        });
      } else if (kind === 'carousel') {
        const picks = sequenceStoryArc(plan.carousel);
        if (!picks.length) throw new Error('Not enough unique photos for a carousel on this trip. Add more photos, then regenerate.');
        const count = picks.length;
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
        const picks = plan.posts;
        stepProgress('Creating your posts', 0.1, '4:5 portrait + 1:1 square editions');
        const allBlobs: Blob[] = [];
        const allIds: string[] = [];
        // best shot as 4:5 and 1:1; next two as 4:5
        if (!picks.length) throw new Error('Not enough unique photos for a posts set on this trip (stories/carousel took priority). Add more photos, then regenerate.');
        // Each selected photo renders exactly once (previously picks[0] was
        // rendered twice — 4:5 and 1:1 — wasting a slot); aspects alternate.
        const jobs: { item: MediaItem; aspect: '4:5' | '1:1' }[] =
          picks.map((item, index) => ({ item, aspect: index % 2 === 0 ? '4:5' as const : '1:1' as const }));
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
        const picks = sequenceStoryArc(plan.stories);
        if (!picks.length) throw new Error('No photos available for stories on this trip.');
        const count = picks.length;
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

  await db.trips.update(trip.id, { resolvedStyle: styleId, resolvedTemplateId: tpl.id, updatedAt: Date.now() });
  return created;
}
