export type MediaKind = 'photo' | 'video';
export type Orientation = 'portrait' | 'landscape' | 'square';
export type SceneLabel =
  | 'sunset' | 'mountain' | 'nature' | 'city' | 'people' | 'road'
  | 'water' | 'indoor' | 'unknown';

export type StylePresetId =
  | 'auto' | 'cinematic' | 'natural' | 'luxury' | 'mountain'
  | 'minimal' | 'editorial' | 'nostalgic';

export interface StylePreset {
  id: Exclude<StylePresetId, 'auto'>;
  name: string;
  tagline: string;
  /** CSS filter applied to canvas/video frames (0–100 scale params converted) */
  brightness: number; // percent, 100 = neutral
  contrast: number;
  saturate: number;
  sepia: number;
  hueRotate: number;
  vignette: number; // 0–1
  fade: number; // 0–1 washed highlights
  warmth: string; // overlay rgba
  letterbox: number; // 0–1 fraction of height
}

export type MusicMoodId =
  | 'cinematic' | 'luxury' | 'mountain' | 'editorial' | 'minimal' | 'nostalgic' | 'natural';

export type MusicMode = 'auto' | 'custom' | 'none';

export interface MediaAnalysis {
  score: number; // 0–100 overall quality
  sharpness: number; // Laplacian variance (raw)
  sharpnessNorm: number; // 0–1
  brightness: number; // mean luminance 0–255
  brightnessNorm: number; // 0–1
  contrastStd: number; // luminance std-dev
  colorfulness: number; // Hasler–Süsstrunk metric
  clippedDark: number; // fraction crushed blacks 0–1
  clippedBright: number; // fraction blown highlights 0–1
  entropy: number; // histogram entropy bits
  hash: string; // 64-bit perceptual hash (hex)
  hashBits: number[]; // cached bits for hamming
  dominantHue: number; // 0–360, -1 = monochrome
  scene: SceneLabel;
  sceneScores: Partial<Record<SceneLabel, number>>;
  faces: number; // faces detected (FaceDetector API when available)
  faceArea?: number; // share of frame covered by faces 0–1 (when detected)
  /** Motion energy for video frames/clips 0–1 (frame-difference based) */
  motion?: number;
  /** Audio energy 0–1 for video (loud moments: laughter, cheering, music) */
  audioEnergy?: number;
  /**
   * Memory importance 0–100: quality + people + rarity + chronology.
   * Deliberately separate from technical quality so a slightly soft photo
   * of friends can outrank a sharp empty landscape.
   */
  memoryScore?: number;
  memoryReasons?: string[];
  blurry: boolean;
  tooDark: boolean;
  tooBright: boolean;
}

export interface MediaItem {
  id: string;
  tripId: string;
  kind: MediaKind;
  name: string;
  mime: string;
  size: number;
  blob: Blob; // original, stored locally only
  thumb: Blob; // generated thumbnail
  width: number;
  height: number;
  duration?: number; // video seconds
  orientation: Orientation;
  takenAt?: number; // epoch ms from EXIF when reliable
  gps?: { lat: number; lon: number };
  analysis?: MediaAnalysis;
  isDuplicateOf?: string; // media id of the keeper
  clipStart?: number; // chosen highlight start (video)
  clipDuration?: number;
  /** User-starred moment — strongest "this matters to me" signal */
  favorite?: boolean;
  createdAt: number;
}

/** Editable reel recipe — the saved edit decision list, separate from source media. */
export type OverlayPos = 'top' | 'center' | 'bottom';
export type OverlayStyle = 'clean' | 'bold' | 'film';

export interface ReelRecipeSegment {
  mediaId: string;
  seconds: number;
  /** video only: source start offset in seconds (defaults to analyser clipStart) */
  startOffset?: number;
  /** video only: playback speed multiplier (0.5–2) */
  speed?: number;
  /** burned-in caption for this scene */
  overlayText?: string;
  overlayPos?: OverlayPos;
  overlayStyle?: OverlayStyle;
  /** mute this clip's original audio in the mix */
  muted?: boolean;
}

export interface ReelRecipe {
  templateId: string;
  musicMode: 'auto' | 'custom' | 'none';
  segments: ReelRecipeSegment[];
  /** soundtrack volume 0–1 (defaults to Settings) */
  musicVolume?: number;
  /** original clip audio volume 0–1 */
  clipVolume?: number;
  /** whole-reel colour filter preset id; empty/undefined = template look */
  gradeId?: string;
  /** export width 720|1080 */
  exportWidth?: number;
  exportQuality?: 'high' | 'balanced' | 'fast';
  exportFps?: number;
}

export interface Trip {
  id: string;
  name: string;
  notes?: string;
  dateFrom?: number;
  dateTo?: number;
  style: StylePresetId;
  resolvedStyle?: Exclude<StylePresetId, 'auto'>;
  /** Reel template id, 'auto' (default) or a specific template */
  templateId?: string;
  resolvedTemplateId?: string;
  locationLabel?: string; // user-entered or EXIF-derived label only — never invented
  createdAt: number;
  updatedAt: number;
}

export type CreationKind = 'reel-15' | 'reel-30' | 'reel-60' | 'post' | 'carousel' | 'story-set';

export interface Creation {
  id: string;
  tripId: string;
  kind: CreationKind;
  title: string;
  /** ordered media ids used */
  mediaIds: string[];
  blob?: Blob; // rendered file (reel/post/story cover). Blob absent for carousel (multi-file below)
  blobs?: Blob[]; // carousel slides / story frames
  mime: string;
  width: number;
  height: number;
  duration?: number;
  caption: string;
  hashtags: string[];
  style: Exclude<StylePresetId, 'auto'>;
  templateId?: string;
  recipe?: ReelRecipe;
  musicSource?: 'generated' | 'custom' | 'none';
  hasMusic: boolean;
  createdAt: number;
  status: 'ready' | 'failed';
  error?: string;
}

export interface AppSettings {
  id: 'singleton';
  defaultStyle: StylePresetId;
  defaultTemplate: string; // 'auto' or a ReelTemplate id
  reelWidth: number; // 720 or 1080
  reelFps: number;
  /** Export bitrate tier (High ≈12Mbps @1080p, Balanced ≈8, Fast ≈5) */
  exportQuality?: 'high' | 'balanced' | 'fast';
  musicVolume: number; // 0–1
  musicMode: MusicMode; // auto = generative soundtrack per template
  /** Keep EXIF GPS coordinates on import (off = never stored/exported) */
  keepGps: boolean;
  /** Mix original clip audio into reels (ducked under soundtrack) */
  originalAudio: boolean;
  reduceMotion: boolean;
  autoGenerate: boolean;
}

export interface ImportProgress {
  done: number;
  total: number;
  label: string;
}
