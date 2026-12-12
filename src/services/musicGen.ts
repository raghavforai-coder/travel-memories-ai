import type { MusicMoodId } from '../types';

/**
 * Generative soundtrack composer — original instrumental music synthesised
 * locally with WebAudio (OfflineAudioContext). No copyrighted material, no
 * downloads, works fully offline. Each mood is a chord progression with a
 * pad/bass/melody arrangement (and light drums where the template pulses)
 * rendered to an AudioBuffer that the reel renderer mixes in.
 */

export interface MoodDef {
  bpm: number;
  /** chord progression: each chord = midi notes [root, third, fifth, seventh?] */
  chords: number[][];
  /** beats per chord */
  beatsPerChord: number;
  padWave: OscillatorType;
  padCutoff: number;
  melodyType: OscillatorType;
  melodyDensity: number; // 0–1 probability per beat
  drums: 'none' | 'soft' | 'pulse';
  bassWave: OscillatorType;
}

const m = (...notes: number[]) => notes;

export const MOODS: Record<MusicMoodId, MoodDef> = {
  // Am – F – C – G : emotional cinematic swell
  cinematic: {
    bpm: 76, beatsPerChord: 4, padWave: 'sine', padCutoff: 750,
    melodyType: 'sine', melodyDensity: 0.35, drums: 'none', bassWave: 'sine',
    chords: [m(45, 52, 57, 60), m(41, 48, 53, 57), m(48, 52, 55, 59), m(43, 50, 55, 59)],
  },
  // Fmaj7 – Em7 – Dm7 – Cmaj7 : warm lounge luxury
  luxury: {
    bpm: 72, beatsPerChord: 4, padWave: 'triangle', padCutoff: 1100,
    melodyType: 'triangle', melodyDensity: 0.3, drums: 'soft', bassWave: 'sine',
    chords: [m(41, 45, 52, 57), m(40, 47, 52, 55), m(38, 45, 50, 53), m(36, 43, 48, 52)],
  },
  // C – G – Am – F : bright folk adventure
  mountain: {
    bpm: 96, beatsPerChord: 4, padWave: 'triangle', padCutoff: 1400,
    melodyType: 'triangle', melodyDensity: 0.55, drums: 'soft', bassWave: 'triangle',
    chords: [m(48, 52, 55, 60), m(43, 47, 50, 55), m(45, 48, 52, 57), m(41, 45, 48, 53)],
  },
  // C – Am – F – G : upbeat pop pulse for edits
  editorial: {
    bpm: 112, beatsPerChord: 4, padWave: 'sawtooth', padCutoff: 1800,
    melodyType: 'square', melodyDensity: 0.5, drums: 'pulse', bassWave: 'sine',
    chords: [m(48, 52, 55), m(45, 48, 52), m(41, 45, 48), m(43, 47, 50)],
  },
  // Cmaj7 – Am7 : sparse ambient air
  minimal: {
    bpm: 60, beatsPerChord: 8, padWave: 'sine', padCutoff: 600,
    melodyType: 'sine', melodyDensity: 0.18, drums: 'none', bassWave: 'sine',
    chords: [m(48, 52, 55, 59), m(45, 48, 52, 55)],
  },
  // I – vi – IV – V (C major) : nostalgic piano-ish warmth
  nostalgic: {
    bpm: 68, beatsPerChord: 4, padWave: 'triangle', padCutoff: 900,
    melodyType: 'triangle', melodyDensity: 0.42, drums: 'none', bassWave: 'triangle',
    chords: [m(48, 52, 55), m(45, 48, 52), m(41, 45, 48), m(43, 47, 50)],
  },
  // D – A – Bm – G : calm nature
  natural: {
    bpm: 82, beatsPerChord: 4, padWave: 'sine', padCutoff: 950,
    melodyType: 'sine', melodyDensity: 0.38, drums: 'soft', bassWave: 'sine',
    chords: [m(50, 54, 57, 62), m(45, 49, 52, 57), m(47, 50, 54, 59), m(43, 47, 50, 55)],
  },
};

export const midiFreq = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** Deterministic RNG (mulberry32) so a trip's soundtrack is stable. */
export function seededRng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function moodSeed(mood: MusicMoodId): number {
  let h = 2166136261;
  for (const ch of mood) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Pure, testable melody plan: (beatIndex, midiNote) pairs for a mood. */
export function melodyPlan(mood: MusicMoodId, totalBeats: number): { beat: number; midi: number }[] {
  const def = MOODS[mood];
  const rng = seededRng(moodSeed(mood) ^ 0x9e3779b9);
  const out: { beat: number; midi: number }[] = [];
  for (let beat = 0; beat < totalBeats; beat++) {
    if (rng() > def.melodyDensity) continue;
    const chord = def.chords[Math.floor(beat / def.beatsPerChord) % def.chords.length];
    // melody walks chord tones an octave+ up, occasionally stepping to the 9th
    const idx = Math.floor(rng() * chord.length);
    const stepUp = rng() > 0.75 ? 2 : 0;
    out.push({ beat, midi: chord[idx] + 12 + stepUp });
  }
  return out;
}

function noiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  const rng = seededRng(1234567);
  for (let i = 0; i < len; i++) data[i] = rng() * 2 - 1;
  return buf;
}

/**
 * Render a generative soundtrack for `mood` lasting exactly `seconds`.
 * Returns null when WebAudio offline rendering is unavailable.
 */
export async function generateMusicBuffer(mood: MusicMoodId, seconds: number): Promise<AudioBuffer | null> {
  const AC = typeof window !== 'undefined'
    ? (window.OfflineAudioContext || (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext)
    : undefined;
  if (!AC || seconds <= 0) return null;
  try {
    const def = MOODS[mood];
    const sr = 44100;
    const ctx = new AC(2, Math.ceil(sr * seconds), sr);
    const master = ctx.createGain();
    master.gain.value = 0.85;
    master.connect(ctx.destination);

    // gentle stereo echo for melody space
    const delay = ctx.createDelay(1);
    delay.delayTime.value = (60 / def.bpm) * 0.75;
    const fb = ctx.createGain(); fb.gain.value = 0.28;
    const wet = ctx.createGain(); wet.gain.value = 0.22;
    delay.connect(fb).connect(delay);
    delay.connect(wet).connect(master);

    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass'; padFilter.frequency.value = def.padCutoff; padFilter.Q.value = 0.4;
    padFilter.connect(master);

    const secPerBeat = 60 / def.bpm;
    const totalBeats = Math.ceil(seconds / secPerBeat);
    const noise = noiseBuffer(ctx, Math.min(2, seconds));

    const playPad = (midi: number, t: number, dur: number) => {
      for (const det of [-5, 4]) {
        const osc = ctx.createOscillator();
        osc.type = def.padWave;
        osc.frequency.value = midiFreq(midi);
        osc.detune.value = det;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.055, t + Math.min(0.9, dur * 0.3));
        g.gain.setValueAtTime(0.055, Math.max(t, t + dur - 0.7));
        g.gain.linearRampToValueAtTime(0, t + dur + 0.25);
        osc.connect(g).connect(padFilter);
        osc.start(t); osc.stop(t + dur + 0.4);
      }
    };

    const playBass = (midi: number, t: number, dur: number) => {
      const osc = ctx.createOscillator();
      osc.type = def.bassWave;
      osc.frequency.value = midiFreq(midi - 12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.02, t + Math.min(dur, 1.6));
      osc.connect(g).connect(master);
      osc.start(t); osc.stop(t + dur + 0.1);
    };

    const playPluck = (midi: number, t: number) => {
      const osc = ctx.createOscillator();
      osc.type = def.melodyType;
      osc.frequency.value = midiFreq(midi);
      const g = ctx.createGain();
      const peak = def.melodyType === 'square' ? 0.045 : 0.11;
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 1.1);
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 3200;
      osc.connect(f).connect(g);
      g.connect(master); g.connect(delay);
      osc.start(t); osc.stop(t + 1.3);
    };

    const kick = (t: number, vol: number) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(120, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(g).connect(master);
      osc.start(t); osc.stop(t + 0.3);
    };

    const hat = (t: number, vol: number) => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 6500;
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      src.connect(hp).connect(g).connect(master);
      src.start(t, seededRng(Math.floor(t * 1000) + 7)() * 0.5, 0.1);
    };

    for (let slot = 0; slot * def.beatsPerChord * secPerBeat < seconds; slot++) {
      const t0 = slot * def.beatsPerChord * secPerBeat;
      const chord = def.chords[slot % def.chords.length];
      const slotDur = def.beatsPerChord * secPerBeat;
      for (const note of chord) playPad(note, t0, slotDur);
      playBass(chord[0], t0, slotDur * 0.9);
      // drums
      if (def.drums !== 'none') {
        for (let b = 0; b < def.beatsPerChord; b++) {
          const tb = t0 + b * secPerBeat;
          const isDown = b % 2 === 0;
          if (def.drums === 'pulse') {
            kick(tb, isDown ? 0.5 : 0.22);
            hat(tb + secPerBeat / 2, 0.10);
          } else {
            if (isDown) kick(tb, 0.18);
            hat(tb + secPerBeat / 2, 0.035);
          }
        }
      }
    }
    for (const note of melodyPlan(mood, totalBeats)) {
      playPluck(note.midi, note.beat * secPerBeat);
    }

    return await ctx.startRendering();
  } catch {
    return null;
  }
}
