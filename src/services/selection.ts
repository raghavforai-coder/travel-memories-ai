import type { MediaItem } from '../types';
import { hamming } from './analysis';

/**
 * Best-photo selection: greedy maximal-marginal-relevance.
 * Maximises quality while penalising visual similarity (perceptual hash
 * distance) and rewarding scene diversity — so a reel never shows five
 * near-identical frames in a row.
 */
export function selectDiverse(media: MediaItem[], count: number): MediaItem[] {
  const pool = media
    .filter((m) => m.analysis && !m.isDuplicateOf)
    .sort((a, b) => effectiveScore(b) - effectiveScore(a));
  if (!pool.length) return [];
  const chosen: MediaItem[] = [pool[0]];
  const candidates = pool.slice(1);
  const sceneUsed = new Map<string, number>();

  while (chosen.length < Math.min(count, pool.length) && candidates.length) {
    let bestIdx = 0, bestVal = -Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const a = c.analysis!;
      let minDist = 64;
      for (const ch of chosen) {
        const d = hamming(a.hashBits, ch.analysis!.hashBits);
        if (d < minDist) minDist = d;
      }
      const similarityPenalty = minDist <= 6 ? 34 : minDist <= 10 ? 20 : minDist <= 16 ? 9 : 0;
      const scene = a.scene;
      const sceneCount = sceneUsed.get(scene) ?? 0;
      const scenePenalty = sceneCount >= 3 ? 14 : sceneCount >= 2 ? 7 : 0;
      const value = Math.min(100, effectiveScore(c)) + (c.favorite ? 30 : 0) - similarityPenalty - scenePenalty + (facesBonus(c) ? 3 : 0);
      if (value > bestVal) { bestVal = value; bestIdx = i; }
    }
    const pick = candidates.splice(bestIdx, 1)[0];
    chosen.push(pick);
    sceneUsed.set(pick.analysis!.scene, (sceneUsed.get(pick.analysis!.scene) ?? 0) + 1);
  }
  return chosen;
}

function facesBonus(m: MediaItem): boolean {
  return (m.analysis?.faces ?? 0) > 0;
}

/**
 * Arrange chosen shots into a story arc: strong opener → varied middle →
 * memorable closer (prefer a sunset / high-score wide shot last).
 */
export function sequenceForStory(picks: MediaItem[]): MediaItem[] {
  if (picks.length <= 2) return [...picks];
  const opener = picks[0];
  const rest = picks.slice(1);
  let closerIdx = rest.length - 1;
  let bestCloser = -Infinity;
  rest.forEach((m, i) => {
    const a = m.analysis!;
    const v = a.score + (a.scene === 'sunset' ? 22 : 0) + (a.scene === 'mountain' ? 8 : 0) + (m.orientation === 'landscape' ? 4 : 0);
    if (v > bestCloser) { bestCloser = v; closerIdx = i; }
  });
  const closer = rest.splice(closerIdx, 1)[0];
  return [opener, ...rest, closer];
}

function hueDistance(a: number, b: number): number {
  if (a < 0 || b < 0) return 0; // achromatic: hue carries no evidence either way
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

/**
 * Mark duplicates: perceptual-hash distance alone collides for different
 * photos that merely share a composition (sky over land). A true
 * near-duplicate must ALSO match colour temperature and brightness.
 * Keeper = highest score in the group.
 */
export interface KitPlan {
  reel15: MediaItem[];
  reel30: MediaItem[];
  reel60: MediaItem[];
  carousel: MediaItem[];
  posts: MediaItem[];
  stories: MediaItem[];
}

/**
 * Ranking score used everywhere selection happens. User favourites are the
 * strongest signal (a starred moment always wins), then memory importance,
 * then raw technical quality.
 */
export function effectiveScore(m: MediaItem): number {
  const a = m.analysis;
  if (!a) return 0;
  const base = a.memoryScore ?? a.score;
  return m.favorite ? 1000 + base : base;
}

const byScoreDesc = (a: MediaItem, b: MediaItem) => effectiveScore(b) - effectiveScore(a);

/**
 * Corpus-level memory pass (run after import over the whole trip): rare
 * scenes, trip opener/finale timing, lively clips. Mutates analysis in
 * place and returns the items whose analysis changed.
 */
export function assignMemoryScores(media: MediaItem[]): MediaItem[] {
  const withAnalysis = media.filter((m) => m.analysis);
  if (!withAnalysis.length) return [];
  const sceneCounts = new Map<string, number>();
  for (const m of withAnalysis) sceneCounts.set(m.analysis!.scene, (sceneCounts.get(m.analysis!.scene) ?? 0) + 1);
  const times = withAnalysis.map((m) => m.takenAt).filter((t): t is number => !!t);
  const earliest = times.length ? Math.min(...times) : undefined;
  const latest = times.length ? Math.max(...times) : undefined;
  const changed: MediaItem[] = [];
  for (const m of withAnalysis) {
    const a = m.analysis!;
    const reasons = [...(a.memoryReasons ?? [])];
    let bonus = 0;
    const share = (sceneCounts.get(a.scene) ?? 0) / withAnalysis.length;
    if (a.scene !== 'unknown' && share <= 0.15 && withAnalysis.length >= 6) { bonus += 8; reasons.push('Rare scene in this trip'); }
    if (m.takenAt && earliest !== undefined && m.takenAt === earliest && times.length >= 3) { bonus += 6; reasons.push('Trip opener'); }
    if (m.takenAt && latest !== undefined && m.takenAt === latest && times.length >= 3) { bonus += 5; reasons.push('Final frame'); }
    if ((a.motion ?? 0) >= 0.55) { bonus += 6; reasons.push('Lively clip'); }
    if ((a.audioEnergy ?? 0) >= 0.55) { bonus += 6; reasons.push('Loud, lively moment'); }
    const next = Math.max(0, Math.min(100, (a.memoryScore ?? a.score) + bonus));
    if (next !== a.memoryScore || reasons.join() !== (a.memoryReasons ?? []).join()) {
      a.memoryScore = next;
      a.memoryReasons = [...new Set(reasons)];
      changed.push(m);
    }
  }
  return changed;
}

/**
 * Story-arc sequencing: strongest memory opens, a establishing/varied
 * middle (chronological when dates exist), and a memorable closer
 * (sunset or final frame). Replaces quality-only ordering.
 */
export function sequenceStoryArc(picks: MediaItem[]): MediaItem[] {
  if (picks.length <= 2) return [...picks];
  const pool = [...picks];
  const opener = [...pool].sort((a, b) => effectiveScore(b) - effectiveScore(a))[0];
  pool.splice(pool.indexOf(opener), 1);
  const maxTaken = Math.max(...pool.map((m) => m.takenAt ?? 0));
  const closer = [...pool].sort((a, b) => {
    const va = effectiveScore(a) + (a.analysis?.scene === 'sunset' ? 25 : 0) + (a.takenAt && a.takenAt === maxTaken ? 15 : 0);
    const vb = effectiveScore(b) + (b.analysis?.scene === 'sunset' ? 25 : 0) + (b.takenAt && b.takenAt === maxTaken ? 15 : 0);
    return vb - va;
  })[0];
  pool.splice(pool.indexOf(closer), 1);
  const dated = pool.filter((m) => m.takenAt).length;
  const middle = dated >= pool.length / 2
    ? pool.sort((a, b) => (a.takenAt ?? 0) - (b.takenAt ?? 0))
    : pool.sort(byScoreDesc);
  return [opener, ...middle, closer];
}

/** Evenly spaced picks from the top portion of a ranked list (story variety). */
function spread(takeFrom: MediaItem[], n: number): MediaItem[] {
  if (!takeFrom.length || n <= 0) return [];
  const pool = takeFrom.slice(0, Math.max(n, Math.ceil(takeFrom.length * 0.65)));
  if (pool.length <= n) return [...pool];
  const out: MediaItem[] = [];
  const step = pool.length / n;
  for (let i = 0; i < n; i++) out.push(pool[Math.floor(i * step)]);
  return out;
}

/**
 * Cross-format planner (Instagram-Edits style segregation): every source
 * shot is assigned to ONE primary format so the same photo doesn't appear
 * in the carousel, the posts AND the stories. Videos are reserved for
 * reels first; static formats draw from the photo pool. When a trip is too
 * small for full separation, reuse falls back to the best shots —
 * uniqueness is maximised subject to what's available.
 */
export function planKitMedia(usable: MediaItem[]): KitPlan {
  const photos = usable.filter((m) => m.kind === 'photo').sort(byScoreDesc);
  const videos = usable.filter((m) => m.kind === 'video').sort(byScoreDesc);
  const rankedAll = [...usable].sort(byScoreDesc);
  // Static formats (posts/stories/carousel) use PHOTOS only — a video must
  // never silently become a "post". Video-only trips simply get fewer/no
  // static outputs, and the generator explains why.
  const staticPool = photos;

  const used = new Set<string>();
  // User favourites are reserved for the reels/carousel story — never spent
  // on stories/posts repeats. (Reels are extended cuts, so they may reuse
  // favourites across lengths by design.)
  const favorites = usable.filter((m) => m.favorite).sort(byScoreDesc);
  const reservedFavorites = favorites.slice(0, 6);
  reservedFavorites.forEach((m) => used.add(m.id));
  const takeUnused = (arr: MediaItem[], n: number): MediaItem[] => {
    const out: MediaItem[] = [];
    for (const m of arr) {
      if (out.length >= n) break;
      if (!used.has(m.id)) { out.push(m); used.add(m.id); }
    }
    return out;
  };
  const remaining = () => staticPool.filter((m) => !used.has(m.id));

  // Static-format targets scale with trip size so stories/posts/carousel
  // stay disjoint even on small trips (fewer slides beats repeated photos).
  const P = staticPool.length;
  const [storiesN, postsN, carouselN] =
    P >= 22 ? [5, 3, 8] :
    P >= 17 ? [5, 3, 6] :
    P >= 12 ? [4, 3, 5] :
    P >= 8 ? [3, 2, 3] :
    P >= 5 ? [2, 1, 2] :
    [Math.min(P, 2), P > 2 ? 1 : 0, P > 3 ? 1 : 0];

  // Reserve the reel core first: the strongest remaining photos belong to
  // the reels (the flagship output), static formats take the next tier.
  const reserveN = Math.min(6, Math.max(0, P - (storiesN + postsN + carouselN)));
  const reelCore = takeUnused(staticPool, reserveN);

  // 1) Stories — a spread of the strongest remaining photos (variety)
  const stories = spread(remaining(), storiesN);
  stories.forEach((m) => used.add(m.id));

  // 2) Posts — next best unused photos, portrait/square preferred (4:5 posts)
  const postsCandidates = remaining().sort((a, b) => {
    const ob = (m: MediaItem) => (m.orientation === 'portrait' ? 6 : m.orientation === 'square' ? 3 : 0);
    return (effectiveScore(b) + ob(b)) - (effectiveScore(a) + ob(a));
  });
  const posts: MediaItem[] = [];
  for (const m of postsCandidates) {
    if (posts.length >= postsN) break;
    posts.push(m);
    used.add(m.id);
  }

  // 3) Carousel — next best unused photos
  const carousel = takeUnused(staticPool, carouselN);

  // 4) Reels — reserved core + everything left (photos + all videos)
  const reelPhotos = [...reelCore, ...remaining()];
  const reelUsed = new Set<string>();
  const takeReel = (arr: MediaItem[], n: number, into: MediaItem[]) => {
    for (const m of arr) {
      if (into.length >= n) break;
      if (!reelUsed.has(m.id)) { into.push(m); reelUsed.add(m.id); }
    }
  };
  const reel15: MediaItem[] = [];
  for (const f of reservedFavorites) { if (reel15.length < 6) { reel15.push(f); reelUsed.add(f.id); } }
  takeReel(videos, 2, reel15);
  takeReel(reelPhotos, 6, reel15);
  const reel30 = [...reel15];
  for (const f of favorites.slice(6, 10)) { if (reel30.length < 10 && !reel30.some((x) => x.id === f.id)) { reel30.push(f); reelUsed.add(f.id); } }
  takeReel(videos, 4, reel30);
  takeReel(reelPhotos, 10, reel30);
  const reel60 = [...reel30];
  for (const f of favorites.slice(10)) { if (!reel60.some((x) => x.id === f.id)) { reel60.push(f); reelUsed.add(f.id); } }
  takeReel(videos, 99, reel60);
  takeReel(reelPhotos, 16, reel60);

  // Reels are extended cuts (15s ⊂ 30s ⊂ 60s) by design, so they may reuse
  // the strongest shots when a trip is small. Static formats must NOT:
  // they return exactly their disjoint allocation — smaller sets instead of
  // repeated photographs (verified fix: previously fill() here silently
  // reintroduced already-allocated media into carousel/posts/stories).
  const fillReels = (arr: MediaItem[], n: number) => {
    const out = [...arr];
    for (const m of rankedAll) {
      if (out.length >= n) break;
      if (!out.some((x) => x.id === m.id)) out.push(m);
    }
    return out;
  };
  return {
    reel15: fillReels(reel15, Math.min(6, rankedAll.length)),
    reel30: fillReels(reel30, Math.min(10, rankedAll.length)),
    reel60: fillReels(reel60, Math.min(16, rankedAll.length)),
    carousel,
    posts,
    stories,
  };
}

/** Move an item in an array (pure, used by the timeline editor). */
export function moveInArray<T>(arr: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= arr.length || to >= arr.length) return [...arr];
  const next = [...arr];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * Split a scene into two halves (timeline editor). The second half's video
 * start advances by the source time consumed by the first half.
 * Returns a copy unchanged when the scene is too short or index invalid.
 */
export function splitScene<T extends { seconds: number; startOffset?: number; speed?: number }>(
  rows: T[],
  idx: number,
): T[] {
  if (idx < 0 || idx >= rows.length) return [...rows];
  const row = rows[idx];
  if (row.seconds < 2) return [...rows];
  const half = Math.round((row.seconds / 2) * 2) / 2;
  const rest = Math.round((row.seconds - half) * 2) / 2;
  if (half < 0.5 || rest < 0.5) return [...rows];
  const second: T = { ...row, seconds: rest };
  if (row.startOffset != null) {
    second.startOffset = Math.round((row.startOffset + half * (row.speed ?? 1)) * 10) / 10;
  }
  // second copy carries no overlay — the caption belongs to the first half
  const anySecond = second as T & { overlayText?: string; overlayPos?: string };
  delete anySecond.overlayText;
  delete anySecond.overlayPos;
  const first: T = { ...row, seconds: half };
  const next = [...rows];
  next.splice(idx, 1, first, second);
  return next;
}

export interface Trimgable {
  seconds: number;
  startOffset?: number;
  speed?: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const clampN = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Trim a scene from an edge (filmstrip drag handles).
 * - right edge: change duration only (1–15s).
 * - left edge (video): move the source start and shrink/grow duration by
 *   the same timeline amount, honouring playback speed. Needs sourceDuration.
 */
export function trimScene<T extends Trimgable>(
  row: T,
  side: 'left' | 'right',
  deltaSec: number,
  sourceDuration?: number,
): T {
  if (side === 'right') {
    return { ...row, seconds: round1(clampN(row.seconds + deltaSec, 1, 15)) };
  }
  if (sourceDuration == null || sourceDuration <= 0) return { ...row };
  const speed = row.speed ?? 1;
  const start = row.startOffset ?? 0;
  const newStart = clampN(start + deltaSec * speed, 0, Math.max(0, sourceDuration - 0.5));
  const actualDelta = (newStart - start) / speed;
  return {
    ...row,
    startOffset: round1(newStart),
    seconds: round1(clampN(row.seconds - actualDelta, 1, 15)),
  };
}

/** Which scene index is playing at time t given per-scene durations. */
export function sceneAtTime(durations: number[], t: number): number {
  let acc = 0;
  for (let i = 0; i < durations.length; i++) {
    if (t < acc + durations[i]) return i;
    acc += durations[i];
  }
  return durations.length - 1;
}

export function markDuplicates(media: MediaItem[]): Map<string, string> {
  const result = new Map<string, string>();
  const sorted = [...media].sort((a, b) => effectiveScore(b) - effectiveScore(a));
  const keepers: MediaItem[] = [];
  for (const m of sorted) {
    if (!m.analysis) continue;
    const dupOf = keepers.find((k) => {
      const ka = k.analysis!, ma = m.analysis!;
      return (
        hamming(ka.hashBits, ma.hashBits) <= 10 &&
        hueDistance(ka.dominantHue, ma.dominantHue) <= 32 &&
        Math.abs(ka.brightness - ma.brightness) <= 34
      );
    });
    if (dupOf) result.set(m.id, dupOf.id);
    else keepers.push(m);
  }
  return result;
}

export interface VideoFrameSample { t: number; score: number; motion?: number; audio?: number }

/**
 * Pick the best highlight window: candidate starts are sampled frame times
 * (natural boundaries near scene changes), scored by quality + motion
 * energy + audio energy (laughter/cheering peaks) across the window.
 */
export function pickVideoWindow(
  frames: VideoFrameSample[],
  duration: number,
  wantSeconds: number,
): { start: number; dur: number } {
  if (!frames.length || !duration) return { start: 0, dur: Math.min(duration || wantSeconds, wantSeconds) };
  const win = Math.min(wantSeconds, duration);
  const value = (f: VideoFrameSample) => f.score + (f.motion ?? 0) * 38 + (f.audio ?? 0) * 30;
  let bestStart = 0, bestScore = -Infinity;
  for (const f of frames) {
    const start = Math.max(0, Math.min(f.t, duration - win));
    const inWin = frames.filter((x) => x.t >= start && x.t <= start + win);
    const avg = inWin.length ? inWin.reduce((s, x) => s + value(x), 0) / inWin.length : 0;
    if (avg > bestScore) { bestScore = avg; bestStart = start; }
  }
  return { start: Math.round(bestStart * 10) / 10, dur: Math.round(win * 10) / 10 };
}
