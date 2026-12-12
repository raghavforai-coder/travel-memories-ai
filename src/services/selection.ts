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
    .sort((a, b) => (b.analysis?.score ?? 0) - (a.analysis?.score ?? 0));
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
      const scenePenalty = sceneCount >= 2 ? 7 : sceneCount >= 3 ? 14 : 0;
      const value = a.score - similarityPenalty - scenePenalty + (facesBonus(c) ? 3 : 0);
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
export function markDuplicates(media: MediaItem[]): Map<string, string> {
  const result = new Map<string, string>();
  const sorted = [...media].sort((a, b) => (b.analysis?.score ?? 0) - (a.analysis?.score ?? 0));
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

/** Pick the best highlight window inside a video from frame analyses. */
export function pickVideoWindow(
  frames: { t: number; score: number }[],
  duration: number,
  wantSeconds: number,
): { start: number; dur: number } {
  if (!frames.length || !duration) return { start: 0, dur: Math.min(duration || wantSeconds, wantSeconds) };
  const win = Math.min(wantSeconds, duration);
  let bestStart = 0, bestScore = -Infinity;
  for (const f of frames) {
    const start = Math.max(0, Math.min(f.t - win / 2, duration - win));
    const inWin = frames.filter((x) => x.t >= start && x.t <= start + win);
    const avg = inWin.length ? inWin.reduce((s, x) => s + x.score, 0) / inWin.length : 0;
    if (avg > bestScore) { bestScore = avg; bestStart = start; }
  }
  return { start: Math.round(bestStart * 10) / 10, dur: Math.round(win * 10) / 10 };
}
