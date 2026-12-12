# Travel Memories AI

A private, **100% on-device** travel-content studio. Upload a trip's photos and
videos and it automatically analyses every frame locally, curates the strongest
shots, and renders Instagram-ready content: 15s / 30s / 60s cinematic reels
(vertical 9:16), a 5–10 photo carousel, individual 4:5 & 1:1 posts, 4–6 stories,
plus captions and hashtags. No account, no servers, no paid APIs, no tracking.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173  (phone + desktop, same Wi-Fi: use your LAN IP)
```

Production build (also generates the PWA service worker + manifest):

```bash
npm run build      # → dist/  (host anywhere static; HTTPS needed for install/SW on phones)
npm run preview    # serve the production build locally
npm test           # unit tests (scoring, duplicates, captions, video windows)
```

> Demo shortcut: in **Create**, tap **“Use sample trip”** to load six bundled
> scenic photos (plus a near-duplicate pair) and watch the full automatic flow.

## How it works

| Stage | Implementation |
|---|---|
| Import | Drag-and-drop (incl. folders on desktop), file picker, mobile gallery. Batched, one decode at a time; thumbnails generated; EXIF date/GPS read via `exifr`. |
| Photo analysis | Deterministic CV on a 320px downscale: Laplacian-variance sharpness, exposure & clipping, colourfulness, entropy, perceptual-hash, colour-zone scene heuristics (sunset/mountain/water/nature/city/people/road/indoor), native `FaceDetector` where available. Quality score 0–100. |
| Duplicates | 64-bit average hash; Hamming distance ≤ 8 → near-duplicate, best-scoring copy is kept, others excluded from selections (never deleted). |
| Video analysis | Duration + 6 representative frames scored the same way; best-scoring window becomes the clip. |
| Selection | Greedy maximal-marginal-relevance: quality − similarity penalty − scene-repetition penalty, then sequenced opener → varied middle → memorable closer. |
| Styles | 7 presets (Cinematic, Natural, Luxury, Mountain, Minimal, Editorial, Nostalgic) applied as canvas colour grades (filter, warmth overlay, lifted blacks, vignette, optional letterbox). *Auto* picks by scene vote + warmth. |
| Reels | Real-time Canvas renderer (720×1280 or 1080×1920, 24/30fps): Ken Burns motion, crossfades, live video clips, title/end cards, progress + cancellation. Optional user-supplied soundtrack mixed with WebAudio fades. Exports MP4 (H.264) where the browser supports it, else WebM. |
| Posts / carousel / stories | Canvas-rendered graded JPEGs at exact Instagram sizes with minimal editorial typography. |
| Captions | Local templates driven **only** by real metadata (your trip/place labels, verified EXIF dates, detected scenes). Locations/dates are never invented. Unit-tested. |
| Storage | IndexedDB via Dexie: trips, originals, thumbnails, creations, settings. Persistent-storage request, usage meter, per-trip ZIP export, metadata backup export/import, full wipe. |
| PWA | `vite-plugin-pwa`: manifest, icons (SVG + PNG + maskable), offline app-shell precache, install prompt handling, safe-area mobile nav. |

## Honest limitations (by design, not oversights)

- **Transformers.js / MediaPipe models** are 10–100 MB+ downloads that break
  offline-first mobile use; the deterministic CV above runs instantly offline
  and is fully explainable. Native `FaceDetector` (Chrome/Edge) is used when
  present; elsewhere face counts simply stay 0 rather than being faked.
- **FFmpeg.wasm** needs a one-time ~30 MB core download and cannot run on iOS
  Safari. It's wired in as an opt-in engine check (Settings), while reels use
  the real-time Canvas/MediaRecorder engine, which produces the same vertical
  MP4/WebM everywhere modern browsers do. Reels therefore render in real time
  (a 60s reel takes ~60s) — the progress bar is genuine.
- **HEIC** depends on browser decoding (Safari yes; Chrome on Windows usually
  no) — the importer explains this per-file instead of failing silently.
- **Original clip audio** is not mixed into reels (browsers can't reliably
  capture `<video>` audio into a recorder); add your own soundtrack in Create
  and it will be mixed with fades. No soundtrack → silent reel, clearly labelled.
- **Backups** export metadata (not media binaries) so a backup file never
  accidentally carries your photos; finished kits should be downloaded per trip.
- Browser storage can be evicted by the OS — the app warns about this and
  offers persistent-storage requests and ZIP downloads.

## Stack

React 18 · TypeScript · Vite 5 · Tailwind CSS 3 · Dexie (IndexedDB) · exifr ·
JSZip · @ffmpeg/ffmpeg + @ffmpeg/util (optional engine) · vite-plugin-pwa ·
lucide-react · Vitest
