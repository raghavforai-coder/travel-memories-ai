import type { MediaItem, Trip } from '../types';

/**
 * Offline caption engine — deterministic templates driven ONLY by real
 * metadata: the trip name the user entered, verified EXIF dates, scene
 * labels detected on-device. It never invents a place or a date.
 */

export type CaptionTone = 'short' | 'cinematic' | 'natural' | 'adventure';

const OPENERS: Record<CaptionTone, string[]> = {
  short: [
    'Chasing light, one frame at a time.',
    'Somewhere between wander and wonder.',
    'A moment worth keeping.',
    'Golden hour, golden memories.',
    'This one stays with me.',
  ],
  cinematic: [
    'Every journey writes its own light.',
    'The world, seen slowly — one unrepeatable frame at a time.',
    'Some places don’t just appear in photos. They stay in you.',
    'Shot on instinct. Remembered forever.',
    'Where the road ends, the story begins.',
  ],
  natural: [
    'No filter needed when the day looks like this.',
    'Just us, the open sky, and nowhere to rush to.',
    'Real moments, honestly kept.',
    'The best souvenir is a memory like this one.',
    'Grateful for days exactly like this.',
  ],
  adventure: [
    'We came for the view. We stayed for the feeling.',
    'Miles behind us, memories ahead of us.',
    'Adventure looks good on us.',
    'Another chapter, written in altitude and light.',
    'Not all those who wander are lost — some are just getting started.',
  ],
};

const SCENE_LINES: Record<string, string[]> = {
  sunset: ['That sunset earned every mile.', 'Chasing the last light of the day.', 'The sky put on a show.'],
  mountain: ['Thin air, thick memories.', 'Higher than the clouds, lighter than worries.', 'The mountains keep the best secrets.'],
  city: ['City lights and late-night tales.', 'Concrete, colour and a little chaos.', 'The city’s rhythm, our kind of tempo.'],
  people: ['The people make the place.', 'Better together, always.', 'Shared laughs, kept forever.'],
  nature: ['Nature does the talking here.', 'Breathing a little deeper today.', 'Green, quiet, and exactly right.'],
  water: ['Salt air and slow time.', 'By the water is where I belong.', 'Calm looks like this.'],
  road: ['The road brought us here.', 'Window down, worries out.', 'Somewhere between here and there.'],
  indoor: ['Warm corners, warmer company.', 'Home is wherever this is.'],
};

function pick<T>(arr: T[], seed: number): T {
  return arr[Math.abs(seed) % arr.length];
}

export function formatTripDate(trip: Trip, media: MediaItem[]): string | null {
  if (trip.dateFrom) {
    return new Date(trip.dateFrom).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  }
  const dates = media.map((m) => m.takenAt).filter((d): d is number => !!d);
  if (dates.length >= Math.max(3, media.length * 0.3)) {
    const min = Math.min(...dates);
    return new Date(min).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  }
  return null;
}

export function dominantScene(media: MediaItem[]): string | null {
  const counts = new Map<string, number>();
  for (const m of media) {
    const s = m.analysis?.scene;
    if (s && s !== 'unknown') counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  let best: string | null = null, n = 0;
  counts.forEach((v, k) => { if (v > n) { n = v; best = k; } });
  return best;
}

export interface CaptionSet { tone: CaptionTone; caption: string; hashtags: string[] }

export function generateCaptions(trip: Trip, media: MediaItem[], seed = 0): CaptionSet[] {
  const date = formatTripDate(trip, media);
  const scene = dominantScene(media);
  const sceneLine = scene ? pick(SCENE_LINES[scene] ?? OPENERS.natural, seed) : null;
  const place = trip.locationLabel?.trim() || null;

  const make = (tone: CaptionTone, idx: number): CaptionSet => {
    const opener = pick(OPENERS[tone], seed + idx * 7 + tone.length);
    const parts: string[] = [opener];
    if (tone !== 'short' && sceneLine && idx % 2 === 0) parts.push(sceneLine);
    if (tone === 'cinematic' && place) parts.push(`— ${place}${date ? ` · ${date}` : ''}`);
    else if (tone === 'natural' && date) parts.push(date);
    return { tone, caption: parts.join(' '), hashtags: buildHashtags(trip, media, scene) };
  };
  return [
    make('short', 0),
    make('cinematic', 1),
    make('natural', 2),
    make('adventure', 3),
  ];
}

export function buildHashtags(trip: Trip, media: MediaItem[], scene?: string | null): string[] {
  const tags = new Set<string>(['TravelMemoriesAI', 'Wanderlust', 'TravelPhotography', 'InstaTravel']);
  const sc = scene ?? dominantScene(media);
  const sceneTags: Record<string, string[]> = {
    sunset: ['GoldenHour', 'SunsetChaser', 'ChasingLight'],
    mountain: ['MountainViews', 'AdventureAwaits', 'HikingLife'],
    city: ['CityExploration', 'UrbanTravel', 'CityLights'],
    people: ['TravelTogether', 'MemoriesMade', 'GoodVibes'],
    nature: ['NatureLovers', 'IntoTheWild', 'EarthPix'],
    water: ['OceanVibes', 'ByTheSea', 'TravelByTheWater'],
    road: ['RoadTrip', 'OnTheRoad', 'VanLife'],
  };
  (sceneTags[sc ?? ''] ?? []).forEach((t) => tags.add(t));
  if (trip.locationLabel) {
    const clean = trip.locationLabel.replace(/[^a-zA-Z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).join('');
    if (clean) tags.add(clean);
  }
  const date = formatTripDate(trip, media);
  if (date) {
    const d = new Date(media.map((m) => m.takenAt).filter(Boolean)[0] as number);
    if (!isNaN(d.getTime())) tags.add(`Travel${d.getFullYear()}`);
  }
  return [...tags].slice(0, 18);
}

export function fullCaptionText(c: CaptionSet): string {
  return `${c.caption}\n\n${c.hashtags.map((h) => `#${h}`).join(' ')}`;
}
