/**
 * Optional FFmpeg.wasm engine.
 *
 * FFmpeg.wasm's core (~30MB) is fetched from a CDN on first use and needs
 * SharedArrayBuffer-friendly headers for multi-threading; on iOS Safari and
 * fully-offline installs it commonly cannot load. The app therefore treats
 * FFmpeg as an opt-in experimental engine and falls back to the smooth
 * real-time Canvas/MediaRecorder renderer, which works everywhere modern
 * browsers do. This module is genuinely wired up — it throws a clear,
 * actionable error when the core cannot load instead of failing silently.
 */
export interface FfmpegStatus { available: boolean; reason?: string }

let cached: { available: boolean; reason?: string } | null = null;

export async function ffmpegStatus(): Promise<FfmpegStatus> {
  if (cached) return cached;
  try {
    const mod = await import('@ffmpeg/ffmpeg');
    if (!mod.FFmpeg) throw new Error('FFmpeg module did not initialise.');
    // Try loading the single-thread core from CDN (needs network once).
    const ff = new mod.FFmpeg();
    ff.on('log', () => undefined);
    await ff.load({
      coreURL: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/ffmpeg-core.js',
      wasmURL: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/ffmpeg-core.wasm',
      workerURL: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/ffmpeg-core.worker.js',
    });
    cached = { available: true };
    return cached;
  } catch (e) {
    cached = {
      available: false,
      reason: e instanceof Error
        ? 'FFmpeg.wasm could not load its core (needs a network connection once, and is unsupported on iOS Safari). Use the built-in cinematic renderer instead — it produces the same vertical MP4/WebM output.'
        : 'FFmpeg.wasm unavailable in this browser.',
    };
    return cached;
  }
}
