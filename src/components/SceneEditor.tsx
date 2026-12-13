import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Clapperboard, Copy, LayoutGrid, Music4, Pause, Play, Plus, Redo2, Save, Scissors, Trash2, Type, Undo2, Wand2, X } from 'lucide-react';
import type { AppSettings, Creation, MediaItem, OverlayPos, OverlayStyle, ReelRecipe, ReelRecipeSegment } from '../types';
import { db } from '../db';
import { BlobImg } from './ui';
import { REEL_TEMPLATES, TEMPLATE_MAP, pickTemplate, templatePreset } from '../services/templates';
import { renderReel, type ReelSegment } from '../services/reelRenderer';
import { generateMusicBuffer } from '../services/musicGen';
import { generateCaptions } from '../services/caption';
import { moveInArray, sceneAtTime, splitScene, trimScene } from '../services/selection';
import { STYLE_PRESETS, cssFilter } from '../services/grade';

interface SceneRow {
  mediaId: string;
  seconds: number;
  startOffset?: number;
  speed?: number;
  overlayText?: string;
  overlayPos?: OverlayPos;
  overlayStyle?: OverlayStyle;
  muted?: boolean;
}

interface Snapshot {
  rows: SceneRow[];
  templateId: string;
  musicMode: 'auto' | 'none' | 'custom';
  selected: number;
  gradeId: string;
  musicVolume: number;
  clipVolume: number;
  exportWidth: number;
  exportQuality: 'high' | 'balanced' | 'fast';
  exportFps: number;
}

type EditorTab = 'clips' | 'text' | 'audio' | 'filters' | 'format';
const TABS: { id: EditorTab; label: string; icon: typeof Clapperboard }[] = [
  { id: 'clips', label: 'Clips', icon: Clapperboard },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'audio', label: 'Audio', icon: Music4 },
  { id: 'filters', label: 'Filters', icon: Wand2 },
  { id: 'format', label: 'Format', icon: LayoutGrid },
];

/**
 * Visual timeline editor (Edits/CapCut-style filmstrip):
 * - proportional filmstrip of scenes with a synced playhead over a live preview
 * - click a scene to select it; click the strip to seek the preview
 * - drag scenes to reorder (desktop), ◀ ▶ buttons (touch)
 * - per-scene duration, replace-shot, remove; template + soundtrack swap
 * - re-render writes a new file + recipe; source media is never modified.
 * Preview plays the *current* render — edits apply when you re-render.
 */
export default function SceneEditor({
  creation, tripMedia, settings, onClose, onSaved, onDraft, toast,
}: {
  creation: Creation;
  tripMedia: MediaItem[];
  settings: AppSettings;
  onClose: () => void;
  onSaved: () => void;
  onDraft?: () => void;
  toast: (k: 'ok' | 'err' | 'info', t: string) => void;
}) {
  const byId = useMemo(() => new Map(tripMedia.map((m) => [m.id, m])), [tripMedia]);
  const initial: SceneRow[] = useMemo(() => {
    if (creation.recipe?.segments?.length) return creation.recipe.segments.map((s) => ({ ...s }));
    const ids = creation.mediaIds.length ? creation.mediaIds : tripMedia.slice(0, 6).map((m) => m.id);
    const each = Math.max(1.5, (creation.duration ?? 15) / Math.max(1, ids.length));
    return ids.map((id) => ({ mediaId: id, seconds: Math.round(each * 2) / 2 }));
  }, [creation, tripMedia]);

  const [rows, setRows] = useState<SceneRow[]>(initial);
  const [selected, setSelected] = useState(0);
  const [templateId, setTemplateId] = useState<string>(
    creation.templateId ?? (settings.defaultTemplate && settings.defaultTemplate !== 'auto' ? settings.defaultTemplate : 'auto'),
  );
  const [musicMode, setMusicMode] = useState<'auto' | 'none' | 'custom'>(
    creation.recipe?.musicMode === 'none' ? 'none' : 'auto',
  );
  const [musicFile, setMusicFile] = useState<File | null>(null);
  const [tab, setTab] = useState<EditorTab>('clips');
  const [gradeId, setGradeId] = useState<string>(creation.recipe?.gradeId ?? '');
  const [musicVolume, setMusicVolume] = useState(creation.recipe?.musicVolume ?? settings.musicVolume);
  const [clipVolume, setClipVolume] = useState(creation.recipe?.clipVolume ?? 0.35);
  const [exportWidth, setExportWidth] = useState(creation.recipe?.exportWidth ?? (creation.width === 1080 ? 1080 : settings.reelWidth));
  const [exportQuality, setExportQuality] = useState<'high' | 'balanced' | 'fast'>(creation.recipe?.exportQuality ?? settings.exportQuality ?? 'high');
  const [exportFps, setExportFps] = useState(creation.recipe?.exportFps ?? settings.reelFps);
  const [busy, setBusy] = useState<{ frac: number; label: string } | null>(null);
  const signalRef = useRef({ cancelled: false });
  const fileRef = useRef<HTMLInputElement>(null);

  // Preview player (current render)
  const videoRef = useRef<HTMLVideoElement>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [playing, setPlaying] = useState(false);
  const [playT, setPlayT] = useState(0);
  const [playDur, setPlayDur] = useState(0);
  useEffect(() => {
    if (!creation.blob || !creation.blob.size) return;
    const url = URL.createObjectURL(creation.blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [creation.blob]);

  const total = rows.reduce((s, r) => s + r.seconds, 0);
  const sel = Math.max(0, Math.min(selected, rows.length - 1));
  const selRow = rows[sel];
  const selItem = selRow ? byId.get(selRow.mediaId) : undefined;
  const usedIds = new Set(rows.map((r) => r.mediaId));
  const unused = tripMedia.filter((m) => !usedIds.has(m.id) && m.analysis && !m.isDuplicateOf);

  // Undo/redo stacks (discrete actions record history; sliders/typing do not)
  const [past, setPast] = useState<Snapshot[]>([]);
  const [future, setFuture] = useState<Snapshot[]>([]);
  const snapshot = (): Snapshot => ({
    rows: rows.map((r) => ({ ...r })), templateId, musicMode, selected,
    gradeId, musicVolume, clipVolume, exportWidth, exportQuality, exportFps,
  });
  const pushPast = () => {
    setPast((p) => [...p.slice(-29), snapshot()]);
    setFuture([]);
  };
  const applySnap = (s: Snapshot) => {
    setRows(s.rows.map((r) => ({ ...r })));
    setTemplateId(s.templateId);
    setMusicMode(s.musicMode);
    setSelected(s.selected);
    setGradeId(s.gradeId);
    setMusicVolume(s.musicVolume);
    setClipVolume(s.clipVolume);
    setExportWidth(s.exportWidth);
    setExportQuality(s.exportQuality);
    setExportFps(s.exportFps);
  };
  const undo = () => {
    if (!past.length) return;
    const prev = past[past.length - 1];
    setFuture((f) => [...f, snapshot()]);
    setPast((p) => p.slice(0, -1));
    applySnap(prev);
  };
  const redo = () => {
    if (!future.length) return;
    const next = future[future.length - 1];
    setPast((p) => [...p, snapshot()]);
    setFuture((f) => f.slice(0, -1));
    applySnap(next);
  };

  const patch = (i: number, p: Partial<SceneRow>, record = false) => {
    if (record) pushPast();
    setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  };
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    pushPast();
    setRows(moveInArray(rows, i, j));
    setSelected(j);
  };
  const remove = (i: number) => {
    pushPast();
    setRows(rows.filter((_, j) => j !== i));
    setSelected(Math.max(0, Math.min(selected, rows.length - 2)));
  };
  const addScene = () => {
    const cand = unused[0];
    if (!cand) { toast('info', 'No unused analysed shots left in this trip to add.'); return; }
    pushPast();
    setRows([...rows, { mediaId: cand.id, seconds: 2.5 }]);
    setSelected(rows.length);
  };
  const duplicateSelected = () => {
    if (!rows[sel]) return;
    pushPast();
    const copy = { ...rows[sel] };
    setRows([...rows.slice(0, sel + 1), copy, ...rows.slice(sel + 1)]);
    setSelected(sel + 1);
    toast('ok', `Scene ${sel + 1} duplicated.`);
  };
  const splitSelected = () => {
    const next = splitScene(rows, sel);
    if (next.length === rows.length) { toast('info', 'Scene is too short to split (needs at least 2s).'); return; }
    pushPast();
    setRows(next);
    toast('ok', `Scene ${sel + 1} split into two.`);
  };

  /** Drag a clip's edge handle to trim it (left edge = video start, right = duration). */
  const startTrim = (e: React.PointerEvent, i: number, side: 'left' | 'right', block: HTMLElement) => {
    e.stopPropagation();
    e.preventDefault();
    setSelected(i);
    pushPast();
    const startX = e.clientX;
    const startRow = { ...rows[i] };
    const item = byId.get(startRow.mediaId);
    const width = block.clientWidth || 80;
    const onMove = (ev: PointerEvent) => {
      const delta = ((ev.clientX - startX) / width) * startRow.seconds;
      const next = trimScene(startRow, side, delta, item?.kind === 'video' ? item.duration : undefined);
      setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...next } : r)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const toRecipeSegment = (r: SceneRow): ReelRecipeSegment => {
    const seg: ReelRecipeSegment = { mediaId: r.mediaId, seconds: r.seconds };
    if (r.startOffset != null) seg.startOffset = r.startOffset;
    if (r.speed != null && r.speed !== 1) seg.speed = r.speed;
    if (r.overlayText?.trim()) {
      seg.overlayText = r.overlayText.trim();
      seg.overlayPos = r.overlayPos ?? 'bottom';
      if (r.overlayStyle) seg.overlayStyle = r.overlayStyle;
    }
    if (r.muted) seg.muted = true;
    return seg;
  };
  const buildRecipe = (resolvedTplId: string): ReelRecipe => ({
    templateId: resolvedTplId,
    musicMode,
    segments: rows.map(toRecipeSegment),
    musicVolume,
    clipVolume,
    ...(gradeId ? { gradeId } : {}),
    exportWidth,
    exportQuality,
    exportFps,
  });

  const saveDraft = async () => {
    if (!rows.length) { toast('err', 'Add at least one scene first.'); return; }
    const usableForPick = tripMedia.filter((m) => m.analysis && !m.isDuplicateOf);
    const resolvedId = templateId === 'auto'
      ? pickTemplate(usableForPick.length ? usableForPick : rows.map((r) => byId.get(r.mediaId)).filter(Boolean) as MediaItem[]).template.id
      : templateId;
    await db.creations.update(creation.id, { recipe: buildRecipe(resolvedId), templateId: resolvedId });
    toast('ok', 'Draft saved — re-render when you are happy with the cut.');
    onDraft?.();
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) { void v.play().catch(() => {}); } else { v.pause(); }
  };

  const pendingSeek = useRef<number | null>(null);
  const onStripClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const v = videoRef.current;
    const timelineT = frac * total;
    const idx = sceneAtTime(rows.map((r) => r.seconds), timelineT);
    setSelected(idx);
    if (v && v.duration) {
      v.currentTime = frac * v.duration;
      setPlayT(v.currentTime);
      pendingSeek.current = null;
    } else {
      pendingSeek.current = frac; // metadata not ready yet — seek on load
    }
  };

  const playFrac = playDur > 0 ? playT / playDur : 0;

  const rerender = async () => {
    if (!rows.length) { toast('err', 'Add at least one scene first.'); return; }
    const items = rows.map((r) => byId.get(r.mediaId)).filter(Boolean) as MediaItem[];
    if (items.length !== rows.length) { toast('err', 'Some scenes reference missing media. Remove them and try again.'); return; }
    if (musicMode === 'custom' && !musicFile) { toast('err', 'Choose your audio file for the custom soundtrack.'); return; }
    const usableForPick = tripMedia.filter((m) => m.analysis && !m.isDuplicateOf);
    const tpl = templateId === 'auto' ? pickTemplate(usableForPick.length ? usableForPick : items).template : TEMPLATE_MAP[templateId];
    const segments: ReelSegment[] = items.map((item, i) => ({
      item,
      seconds: rows[i].seconds,
      startOffset: rows[i].startOffset,
      speed: rows[i].speed,
      overlayText: rows[i].overlayText,
      overlayPos: rows[i].overlayPos,
      overlayStyle: rows[i].overlayStyle,
      muted: rows[i].muted,
    }));
    signalRef.current = { cancelled: false };
    setBusy({ frac: 0, label: `Re-rendering with ${tpl.name}…` });
    try {
      const musicBuffer = musicMode === 'auto' ? await generateMusicBuffer(tpl.musicMood, total) : null;
      const tripName = creation.title.replace(/ —.*$/, '') || 'My Reel';
      const captions = generateCaptions(
        { id: creation.tripId, name: tripName, style: 'auto', createdAt: 0, updatedAt: 0 },
        usableForPick, 3,
      );
      const preset = gradeId && STYLE_PRESETS[gradeId as keyof typeof STYLE_PRESETS]
        ? { ...STYLE_PRESETS[gradeId as keyof typeof STYLE_PRESETS], letterbox: tpl.letterbox }
        : templatePreset(tpl);
      const { blob, mime } = await renderReel({
        trip: { id: creation.tripId, name: tripName, style: 'auto', createdAt: 0, updatedAt: 0 },
        segments,
        preset,
        template: tpl,
        hookText: tpl.titleStyle === 'bold' || tpl.titleStyle === 'serif' ? captions[0].caption : undefined,
        width: exportWidth,
        fps: exportFps,
        exportQuality,
        music: musicMode === 'custom' ? musicFile : null,
        musicBuffer,
        originalAudio: settings.originalAudio !== false && clipVolume > 0.01,
        clipVolume,
        musicVolume,
        signal: signalRef.current,
        onProgress: (f, label) => setBusy({ frac: Math.round(f * 100) / 100, label }),
      });
      const recipe: ReelRecipe = buildRecipe(tpl.id);
      await db.creations.update(creation.id, {
        blob, mime, duration: Math.round(total * 10) / 10,
        ...(gradeId ? { style: gradeId as Creation['style'] } : {}),
        width: exportWidth,
        height: Math.round(exportWidth * 16 / 9),
        mediaIds: items.map((i) => i.id),
        templateId: tpl.id, recipe,
        musicSource: musicMode === 'custom' ? 'custom' : musicMode === 'auto' ? 'generated' : 'none',
        hasMusic: musicMode !== 'none',
        status: 'ready', error: undefined,
      });
      setBusy(null);
      toast('ok', `Re-rendered with ${tpl.name} — ${Math.round(total)}s, ${items.length} scenes.`);
      onSaved();
      onClose();
    } catch (e) {
      setBusy(null);
      if (e instanceof DOMException && e.name === 'AbortError') toast('info', 'Re-render cancelled — your previous cut is untouched.');
      else toast('err', e instanceof Error ? e.message : 'Re-render failed on this device.');
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[85] bg-charcoal-900/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="card w-full max-w-2xl max-h-[94vh] overflow-y-auto rounded-b-none sm:rounded-3xl p-5 animate-fadeUp">
        <div className="flex items-start justify-between gap-3 mb-1">
          <div>
            <h3 className="font-serif text-2xl flex items-center gap-2"><Clapperboard className="w-6 h-6 text-amber-700" /> Timeline editor</h3>
            <p className="text-xs text-stone-500">{creation.title} · {rows.length} scenes · {total.toFixed(1)}s. Tap a scene to edit it; drag to reorder. Originals are never modified.</p>
          </div>
          <div className="flex gap-1.5 shrink-0">
            <button onClick={undo} disabled={!past.length} aria-label="Undo" title="Undo" className="w-9 h-9 rounded-full bg-ivory-200 flex items-center justify-center disabled:opacity-30"><Undo2 className="w-4 h-4" /></button>
            <button onClick={redo} disabled={!future.length} aria-label="Redo" title="Redo" className="w-9 h-9 rounded-full bg-ivory-200 flex items-center justify-center disabled:opacity-30"><Redo2 className="w-4 h-4" /></button>
            <button onClick={onClose} aria-label="Close editor" className="w-9 h-9 rounded-full bg-ivory-200 flex items-center justify-center"><X className="w-4 h-4" /></button>
          </div>
        </div>

        {/* Preview */}
        {previewUrl && (
          <div className="mt-3 flex justify-center">
            <div className="relative bg-black rounded-3xl overflow-hidden shadow-lift" style={{ width: 'min(220px, 60vw)', aspectRatio: '9/16' }}>
              <video
                ref={videoRef}
                src={previewUrl}
                className="w-full h-full object-cover cursor-pointer"
                playsInline
                onClick={togglePlay}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onTimeUpdate={(e) => setPlayT(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => {
                  setPlayDur(e.currentTarget.duration || 0);
                  if (pendingSeek.current != null && e.currentTarget.duration) {
                    e.currentTarget.currentTime = pendingSeek.current * e.currentTarget.duration;
                    setPlayT(e.currentTarget.currentTime);
                    pendingSeek.current = null;
                  }
                }}
              />
              <button
                onClick={togglePlay}
                aria-label={playing ? 'Pause preview' : 'Play preview'}
                className="absolute bottom-2 right-2 w-9 h-9 rounded-full bg-black/55 text-white backdrop-blur flex items-center justify-center"
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
              </button>
              <span className="chip absolute top-2 left-2 bg-black/55 text-white backdrop-blur !text-[10px]">Current render</span>
            </div>
          </div>
        )}

        {/* Filmstrip timeline */}
        <div className="mt-4">
          <div
            className="relative flex gap-1 rounded-2xl bg-charcoal-900 p-1.5 overflow-x-auto no-scrollbar cursor-pointer select-none"
            onClick={onStripClick}
            role="slider"
            aria-label="Timeline — click to seek preview"
            aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(playFrac * total)}
          >
            {rows.map((row, i) => {
              const item = byId.get(row.mediaId);
              const isSel = i === sel;
              return (
                <div
                  key={`${row.mediaId}-${i}`}
                  draggable
                  onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(i)); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = Number(e.dataTransfer.getData('text/plain'));
                    if (!Number.isNaN(from) && from !== i) { pushPast(); setRows(moveInArray(rows, from, i)); setSelected(i); }
                  }}
                  onClick={(e) => { e.stopPropagation(); setSelected(i); }}
                  className={`relative shrink-0 rounded-xl overflow-hidden transition-shadow ${isSel ? 'ring-2 ring-amber-400 ring-offset-1 ring-offset-charcoal-900' : 'ring-1 ring-white/20'}`}
                  style={{ width: `${Math.max(52, (row.seconds / Math.max(0.1, total)) * 520)}px` }}
                  title={`${item?.name ?? ''} · ${row.seconds.toFixed(1)}s — drag to reorder`}
                >
                  <BlobImg blob={item?.thumb} alt={item?.name ?? ''} className="w-full h-20 object-cover pointer-events-none" />
                  <span
                    role="slider" aria-label={`Trim start of scene ${i + 1}`} tabIndex={0}
                    onPointerDown={(e) => startTrim(e, i, 'left', e.currentTarget.parentElement as HTMLElement)}
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-0 top-0 h-full w-3 cursor-ew-resize z-10 bg-gradient-to-r from-white/25 to-transparent hover:from-amber-400/60"
                  />
                  <span
                    role="slider" aria-label={`Trim end of scene ${i + 1}`} tabIndex={0}
                    onPointerDown={(e) => startTrim(e, i, 'right', e.currentTarget.parentElement as HTMLElement)}
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-0 top-0 h-full w-3 cursor-ew-resize z-10 bg-gradient-to-l from-white/25 to-transparent hover:from-amber-400/60"
                  />
                  {row.muted && <span className="absolute bottom-1 right-4 chip !px-1.5 !py-0.5 !text-[10px] bg-red-600 text-white">Muted</span>}
                  <span className="absolute bottom-1 left-1 chip !px-1.5 !py-0.5 !text-[10px] bg-black/60 text-white backdrop-blur">{row.seconds.toFixed(1)}s</span>
                  <span className="absolute top-1 left-1 chip !px-1.5 !py-0.5 !text-[10px] bg-black/60 text-white backdrop-blur">{i + 1}</span>
                  {row.overlayText?.trim() && <span className="absolute top-1 right-1 chip !px-1.5 !py-0.5 !text-[10px] bg-amber-500 text-white" title={row.overlayText}><Type className="w-3 h-3" /></span>}
                  {row.speed != null && row.speed !== 1 && <span className="absolute bottom-1 right-1 chip !px-1.5 !py-0.5 !text-[10px] bg-black/60 text-white backdrop-blur">{row.speed}×</span>}
                </div>
              );
            })}
            {rows.length === 0 && <p className="text-white/70 text-sm py-6 px-3">No scenes — add one below.</p>}
            {/* playhead */}
            {playDur > 0 && (
              <div className="absolute top-0 bottom-0 pointer-events-none" style={{ left: `calc(${(playFrac * 100).toFixed(2)}% )` }}>
                <div className="w-0.5 h-full bg-red-500 shadow" />
                <div className="absolute -top-0 -left-[5px] w-0 h-0 border-l-[5px] border-r-[5px] border-t-[7px] border-l-transparent border-r-transparent border-t-red-500" />
              </div>
            )}
          </div>
          <div className="flex justify-between text-[11px] text-stone-400 mt-1 px-0.5">
            <span>0:00</span><span>Drag edges to trim · drag clip to reorder · {total.toFixed(1)}s</span>
          </div>
        </div>

        {/* Edits-style tool tabs */}
        <div className="flex gap-1 mt-4 rounded-2xl bg-charcoal-900 p-1" role="tablist" aria-label="Editing tools">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`flex-1 flex flex-col items-center gap-0.5 rounded-xl py-2 text-[10px] font-bold transition ${
                tab === id ? 'bg-amber-600 text-white' : 'text-ivory-200/80 hover:bg-white/10'
              }`}
            >
              <Icon className="w-4 h-4" /> {label}
            </button>
          ))}
        </div>

        {/* Selected scene controls */}
        {tab === 'clips' && selRow && selItem && (
          <div className="card !shadow-none border-amber-200 bg-amber-50/60 p-3.5 mt-3">
            <div className="flex items-center gap-3">
              <BlobImg blob={selItem.thumb} alt={selItem.name} className="w-12 h-16 object-cover rounded-xl shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold truncate">Scene {sel + 1}: {selItem.name}</p>
                <p className="text-[11px] text-stone-500">{selItem.kind === 'video' ? `${selItem.duration ? Math.round(selItem.duration) : '?'}s clip` : `${selItem.width}×${selItem.height}`} · score {selItem.analysis?.score ?? '—'}{selItem.analysis?.memoryScore != null ? ` · ♥${selItem.analysis.memoryScore}` : ''}</p>
                <div className="flex items-center gap-2 mt-1.5">
                  <input
                    type="range" min={1} max={15} step={0.5} value={selRow.seconds}
                    onChange={(e) => patch(sel, { seconds: Number(e.target.value) })}
                    className="flex-1 range-accent" aria-label="Scene duration"
                  />
                  <span className="text-xs font-bold w-12 text-right">{selRow.seconds.toFixed(1)}s</span>
                </div>
              </div>
              <div className="flex flex-col gap-1 shrink-0">
                <button onClick={() => move(sel, -1)} disabled={sel === 0} className="w-8 h-8 rounded-full bg-white border border-ivory-300 flex items-center justify-center disabled:opacity-30" aria-label="Move scene earlier"><ArrowLeft className="w-3.5 h-3.5" /></button>
                <button onClick={() => move(sel, 1)} disabled={sel === rows.length - 1} className="w-8 h-8 rounded-full bg-white border border-ivory-300 flex items-center justify-center disabled:opacity-30" aria-label="Move scene later"><ArrowRight className="w-3.5 h-3.5" /></button>
                <button onClick={() => remove(sel)} className="w-8 h-8 rounded-full bg-white border border-red-200 text-red-600 flex items-center justify-center" aria-label="Remove scene"><Trash2 className="w-3.5 h-3.5" /></button>
                <button onClick={splitSelected} disabled={(selRow.seconds ?? 0) < 2} className="h-8 px-2 rounded-full bg-white border border-ivory-300 flex items-center justify-center gap-1 text-[11px] font-bold disabled:opacity-30" aria-label="Split scene" title="Split this scene into two halves"><Scissors className="w-3.5 h-3.5" /> Split</button>
                <button onClick={duplicateSelected} className="w-8 h-8 rounded-full bg-white border border-ivory-300 flex items-center justify-center" aria-label="Duplicate scene" title="Duplicate this scene"><Copy className="w-3.5 h-3.5" /></button>
              </div>
            </div>
            {selItem.kind === 'video' && (
              <div className="mt-3 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500 shrink-0">Speed</span>
                  {[0.5, 1, 1.5, 2].map((sp) => {
                    const active = (selRow.speed ?? 1) === sp;
                    return (
                      <button
                        key={sp}
                        onClick={() => patch(sel, { speed: sp }, true)}
                        className={`chip !py-1.5 !px-3 transition ${active ? 'bg-charcoal-900 text-white' : 'bg-white border border-ivory-300 text-charcoal-800'}`}
                      >{sp}×</button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500 shrink-0">Start at</span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, (selItem.duration ?? 1) - 0.5)}
                    step={0.5}
                    value={selRow.startOffset ?? selItem.clipStart ?? 0}
                    onChange={(e) => patch(sel, { startOffset: Number(e.target.value) })}
                    className="flex-1 range-accent"
                    aria-label="Clip start offset in seconds"
                  />
                  <span className="text-xs font-bold w-12 text-right">{(selRow.startOffset ?? selItem.clipStart ?? 0).toFixed(1)}s</span>
                </div>
              </div>
            )}
            <select
              className="input !py-1.5 !px-2.5 !text-xs mt-2 w-full"
              value={selRow.mediaId}
              onChange={(e) => patch(sel, { mediaId: e.target.value, startOffset: undefined }, true)}
              aria-label="Replace scene"
            >
              <option value={selRow.mediaId}>{selItem.name} (current)</option>
              {tripMedia.filter((m) => m.id !== selRow.mediaId && !rows.some((r, j) => j !== sel && r.mediaId === m.id)).map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </div>
        )}

        {/* Text panel */}
        {tab === 'text' && selRow && selItem && (
          <div className="card !shadow-none border-amber-200 bg-amber-50/60 p-3.5 mt-3">
            <p className="text-sm font-bold mb-2">Text on scene {sel + 1}</p>
            <div className="flex items-center gap-2">
              <input
                className="input !py-2 !px-2.5 !text-sm flex-1 min-w-0"
                placeholder="Caption on this scene (optional)…"
                value={selRow.overlayText ?? ''}
                maxLength={90}
                onChange={(e) => patch(sel, { overlayText: e.target.value })}
                aria-label="Scene overlay text"
              />
              <select
                className="input !py-2 !px-2 !text-xs !w-[104px] shrink-0"
                value={selRow.overlayPos ?? 'bottom'}
                onChange={(e) => patch(sel, { overlayPos: e.target.value as OverlayPos }, true)}
                aria-label="Overlay position"
              >
                <option value="top">Top</option>
                <option value="center">Center</option>
                <option value="bottom">Bottom</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">Style</span>
              {(['clean', 'bold', 'film'] as OverlayStyle[]).map((s) => (
                <button
                  key={s}
                  onClick={() => patch(sel, { overlayStyle: s }, true)}
                  className={`chip !py-1.5 !px-3 capitalize transition ${(selRow.overlayStyle ?? 'clean') === s ? 'bg-charcoal-900 text-white' : 'bg-white border border-ivory-300 text-charcoal-800'}`}
                >{s}</button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500 w-full">Quick captions</span>
              {(() => {
                const scene = selItem.analysis?.scene;
                const map: Record<string, string[]> = {
                  sunset: ['Golden hour', 'Chasing the light', 'Best view ever'],
                  mountain: ['Top of the world', 'Thin air, big views'],
                  people: ['Good vibes only', 'Core memory', 'Us, always'],
                  water: ['By the water', 'Salt air, slow time'],
                  city: ['City lights', 'Lost in the city'],
                  nature: ['Into the wild', 'Nature did this'],
                  road: ['On the road', 'Adventure awaits'],
                  indoor: ['Warm moments', 'Home vibes'],
                };
                return (map[scene ?? ''] ?? ['Core memory', 'Best day ever', 'Golden hour', 'Wanderlust']).map((t) => (
                  <button key={t} onClick={() => patch(sel, { overlayText: t }, true)} className="chip bg-white border border-ivory-300 text-charcoal-800 hover:border-amber-500">{t}</button>
                ));
              })()}
            </div>
            <p className="text-[11px] text-stone-400 mt-2">Text burns into the render — it applies when you tap Re-render.</p>
          </div>
        )}

        {/* Audio panel */}
        {tab === 'audio' && (
          <div className="card !shadow-none border-amber-200 bg-amber-50/60 p-3.5 mt-3 space-y-3">
            <div>
              <label className="label" htmlFor="musicVol">Soundtrack volume · {Math.round(musicVolume * 100)}%</label>
              <input id="musicVol" type="range" min={0} max={1} step={0.05} value={musicVolume} onChange={(e) => setMusicVolume(Number(e.target.value))} className="w-full range-accent" />
            </div>
            <div>
              <label className="label" htmlFor="clipVol">Original clip audio · {Math.round(clipVolume * 100)}%</label>
              <input id="clipVol" type="range" min={0} max={1} step={0.05} value={clipVolume} onChange={(e) => setClipVolume(Number(e.target.value))} className="w-full range-accent" />
              <p className="text-[11px] text-stone-400">Your videos' real sound (laughter, waves, street noise), ducked under the music.</p>
            </div>
            {selRow && selItem?.kind === 'video' && (
              <button
                onClick={() => patch(sel, { muted: !(selRow.muted ?? false) }, true)}
                className={`chip !py-2 !px-4 transition ${selRow.muted ? 'bg-red-600 text-white' : 'bg-charcoal-900 text-white'}`}
              >
                Scene {sel + 1} audio: {selRow.muted ? 'Muted' : 'On'} — tap to toggle
              </button>
            )}
            <p className="text-[11px] text-stone-400">Soundtrack choice (composed / your file / none) is below with the template.</p>
          </div>
        )}

        {/* Filters panel */}
        {tab === 'filters' && (
          <div className="card !shadow-none border-amber-200 bg-amber-50/60 p-3.5 mt-3">
            <p className="text-sm font-bold mb-0.5">Colour filter</p>
            <p className="text-[11px] text-stone-400 mb-2.5">Applies to the whole reel on re-render. “Template look” keeps the template's own grade.</p>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              <button
                onClick={() => { pushPast(); setGradeId(''); }}
                className={`rounded-2xl overflow-hidden border-2 text-left transition ${!gradeId ? 'border-amber-600 shadow-glow' : 'border-transparent hover:border-amber-300'}`}
              >
                <div className="h-16 bg-gradient-to-br from-amber-600 via-stone-700 to-charcoal-900 flex items-center justify-center">
                  <span className="text-[10px] font-bold text-white/90">TEMPLATE</span>
                </div>
                <p className="text-[11px] font-bold px-1.5 py-1 bg-white">Template look</p>
              </button>
              {Object.values(STYLE_PRESETS).map((p) => (
                <button
                  key={p.id}
                  onClick={() => { pushPast(); setGradeId(p.id); }}
                  className={`rounded-2xl overflow-hidden border-2 text-left transition ${gradeId === p.id ? 'border-amber-600 shadow-glow' : 'border-transparent hover:border-amber-300'}`}
                >
                  <div className="h-16 overflow-hidden bg-ivory-200" style={{ filter: cssFilter(p) }}>
                    {selItem ? <BlobImg blob={selItem.thumb} alt="" className="w-full h-full object-cover" /> : null}
                  </div>
                  <p className="text-[11px] font-bold px-1.5 py-1 bg-white leading-tight">{p.name}</p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Format panel */}
        {tab === 'format' && (
          <div className="card !shadow-none border-amber-200 bg-amber-50/60 p-3.5 mt-3 grid sm:grid-cols-3 gap-3">
            <div>
              <label className="label" htmlFor="expW">Resolution</label>
              <select id="expW" className="input" value={exportWidth} onChange={(e) => { pushPast(); setExportWidth(Number(e.target.value)); }}>
                <option value={1080}>1080 × 1920 — full HD</option>
                <option value={720}>720 × 1280 — faster</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="expQ2">Quality</label>
              <select id="expQ2" className="input" value={exportQuality} onChange={(e) => { pushPast(); setExportQuality(e.target.value as 'high' | 'balanced' | 'fast'); }}>
                <option value="high">High bitrate</option>
                <option value="balanced">Balanced</option>
                <option value="fast">Fast / small file</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="expFps">Frame rate</label>
              <select id="expFps" className="input" value={exportFps} onChange={(e) => { pushPast(); setExportFps(Number(e.target.value)); }}>
                <option value={24}>24 fps — film feel</option>
                <option value={30}>30 fps — standard</option>
                <option value={60}>60 fps — smooth (slow render)</option>
              </select>
            </div>
            <p className="text-[11px] text-stone-400 sm:col-span-3">Format applies on re-render. Codec is MP4/H.264 where supported, otherwise WebM — the button after rendering tells you which you got.</p>
          </div>
        )}

        <button className="btn-ghost w-full mt-3 !border-dashed" onClick={addScene}><Plus className="w-4 h-4" /> Add unused shot</button>

        <div className="grid sm:grid-cols-2 gap-3 mt-4">
          <div>
            <label className="label" htmlFor="sceneTpl">Template</label>
            <select id="sceneTpl" className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="auto">Auto — best fit for this trip</option>
              {REEL_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name} — {t.motionLabel}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="sceneMusic">Soundtrack</label>
            <select id="sceneMusic" className="input" value={musicMode} onChange={(e) => setMusicMode(e.target.value as 'auto' | 'none' | 'custom')}>
              <option value="auto">Composed for this template</option>
              <option value="custom">My audio file</option>
              <option value="none">No music (clip audio only)</option>
            </select>
          </div>
        </div>
        {musicMode === 'custom' && (
          <div className="mt-2">
            <button className="btn-ghost !py-2" onClick={() => fileRef.current?.click()}>{musicFile ? musicFile.name : 'Choose audio file'}</button>
            <input ref={fileRef} type="file" accept="audio/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) setMusicFile(f); e.target.value = ''; }} />
          </div>
        )}

        {busy ? (
          <div className="mt-5">
            <div className="h-2.5 rounded-full bg-ivory-200 overflow-hidden mb-2">
              <div className="h-full rounded-full transition-all" style={{ width: `${Math.round(busy.frac * 100)}%`, background: 'linear-gradient(90deg,#d97706,#b45309)' }} />
            </div>
            <p className="text-xs text-stone-500 mb-3">{busy.label} · {Math.round(busy.frac * 100)}%</p>
            <button className="btn-ghost w-full" onClick={() => { signalRef.current.cancelled = true; }}>Cancel re-render</button>
          </div>
        ) : (
          <div className="flex gap-2 mt-5">
            <button className="btn-ghost !py-3.5 shrink-0" onClick={() => void saveDraft()} disabled={!rows.length}>
              <Save className="w-4 h-4" /> Save draft
            </button>
            <button className="btn-accent flex-1 !py-3.5" onClick={rerender} disabled={!rows.length}>
              <Clapperboard className="w-4 h-4" /> Re-render reel ({total.toFixed(1)}s)
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
