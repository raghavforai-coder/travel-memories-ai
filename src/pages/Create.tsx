import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Music4, ShieldCheck, Sparkles, TriangleAlert, X } from 'lucide-react';
import type { AppSettings, MediaItem, MusicMode, StylePresetId, Trip } from '../types';
import { templatePreset, type ReelTemplate } from '../services/templates';
import { renderReel } from '../services/reelRenderer';
import { generateMusicBuffer } from '../services/musicGen';
import { generateCaptions } from '../services/caption';
import UploadZone from '../components/UploadZone';
import TemplatePicker from '../components/TemplatePicker';
import { ProgressModal } from '../components/ui';
import { db } from '../db';
import { classifyFile, createTrip, importFiles } from '../services/mediaImport';
import { STYLE_PRESETS } from '../services/grade';
import { formatBytes } from '../services/exporter';

const STYLE_OPTIONS: { id: StylePresetId; name: string; hint: string }[] = [
  { id: 'auto', name: 'Automatic (recommended)', hint: 'The studio studies your trip and picks the perfect look.' },
  ...Object.values(STYLE_PRESETS).map((p) => ({ id: p.id as StylePresetId, name: p.name, hint: p.tagline })),
];

export default function Create({
  trips, settings, onToast, onImported, onGenerate, onRefresh,
}: {
  trips: Trip[];
  settings: AppSettings;
  onToast: (kind: 'ok' | 'err' | 'info', text: string) => void;
  onImported: (trip: Trip) => void;
  onGenerate: (trip: Trip, music: Blob | null, musicMode: MusicMode) => void;
  onRefresh: () => void;
}) {
  const [mode, setMode] = useState<'new' | 'existing'>(trips.length ? 'existing' : 'new');
  const [existingId, setExistingId] = useState<string>(trips[0]?.id ?? '');
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [style, setStyle] = useState<StylePresetId>(settings.defaultStyle);
  const [templateId, setTemplateId] = useState<string>(settings.defaultTemplate || 'auto');
  const [files, setFiles] = useState<File[]>([]);
  const [music, setMusic] = useState<File | null>(null);
  const [musicChoice, setMusicChoice] = useState<MusicMode>(
    settings.musicMode === 'custom' ? 'custom' : settings.musicMode === 'none' ? 'none' : 'auto',
  );
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    const img = files.find((f) => f.type.startsWith('image/'));
    if (!img) { setPreviewUrl(null); return; }
    const url = URL.createObjectURL(img);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [files]);
  const musicRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<{ title: string; detail: string; fraction: number } | null>(null);
  const [errors, setErrors] = useState<{ name: string; message: string }[]>([]);
  const signalRef = useRef({ cancelled: false });
  const [tplPreview, setTplPreview] = useState<{ name: string; url: string | null; busy: boolean } | null>(null);
  const previewSignal = useRef({ cancelled: false });
  const previewUrlRef = useRef<string | null>(null);

  /** Real 6-second template preview rendered from the user's own selected files. */
  const renderTemplatePreview = async (tpl: ReelTemplate) => {
    const picked = [...files.filter((f) => f.type.startsWith('image/')), ...files.filter((f) => !f.type.startsWith('image/'))].slice(0, 3);
    if (!picked.length) { onToast('err', 'Choose some photos first — the preview renders with your own footage.'); return; }
    if (previewUrlRef.current) { URL.revokeObjectURL(previewUrlRef.current); previewUrlRef.current = null; }
    previewSignal.current = { cancelled: false };
    setTplPreview({ name: tpl.name, url: null, busy: true });
    try {
      const items: MediaItem[] = picked.map((f, i) => ({
        id: `preview-${i}`, tripId: 'preview', kind: classifyFile(f) ?? 'photo', name: f.name,
        mime: f.type || 'image/jpeg', size: f.size, blob: f, thumb: f,
        width: 0, height: 0, orientation: 'landscape', clipStart: 0, createdAt: Date.now(),
      }));
      const total = 6;
      const segments = items.map((item) => ({ item, seconds: total / items.length }));
      const tripObj: Trip = { id: 'preview', name: name.trim() || 'Preview', style: 'auto', locationLabel: location.trim() || undefined, createdAt: 0, updatedAt: 0 };
      const captions = generateCaptions(tripObj, items, 1);
      const { blob } = await renderReel({
        trip: tripObj, segments, preset: templatePreset(tpl), template: tpl,
        hookText: tpl.titleStyle === 'bold' || tpl.titleStyle === 'serif' ? captions[0].caption : undefined,
        width: 720, fps: 30,
        musicBuffer: await generateMusicBuffer(tpl.musicMood, total),
        originalAudio: settings.originalAudio !== false,
        musicVolume: settings.musicVolume,
        signal: previewSignal.current,
        onProgress: () => {},
      });
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      setTplPreview({ name: tpl.name, url, busy: false });
    } catch (e) {
      setTplPreview(null);
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        onToast('err', e instanceof Error ? e.message : 'Template preview failed on this device.');
      }
    }
  };
  const closePreview = () => {
    previewSignal.current.cancelled = true;
    if (previewUrlRef.current) { URL.revokeObjectURL(previewUrlRef.current); previewUrlRef.current = null; }
    setTplPreview(null);
  };

  const start = async () => {
    if (!files.length) { onToast('err', 'Choose some photos or videos first.'); return; }
    setErrors([]);
    let trip: Trip;
    if (mode === 'new') {
      const suggested = files[0]?.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
      trip = await createTrip(name.trim() || suggested || 'Untitled trip', style, location);
    } else {
      const found = trips.find((t) => t.id === existingId);
      if (!found) { onToast('err', 'Pick a trip to add to.'); return; }
      trip = found;
    }
    await db.trips.update(trip.id, { templateId, style });
    trip = { ...trip, templateId, style };
    signalRef.current = { cancelled: false };
    setBusy({ title: 'Analysing your trip', detail: `0 of ${files.length}`, fraction: 0 });
    try {
      const report = await importFiles(trip, files, (p) => {
        setBusy({
          title: 'Analysing your trip',
          detail: `${p.label} · ${p.done}/${p.total}`,
          fraction: p.total ? p.done / p.total : 0,
        });
      }, signalRef.current);
      setErrors(report.errors);
      onRefresh();
      setBusy(null);
      if (!report.added.length) {
        onToast('err', report.errors[0]?.message ?? 'No files could be processed. See details below.');
        return;
      }
      onToast('ok', `Analysed ${report.added.length} file${report.added.length === 1 ? '' : 's'} — scores, duplicates and scenes are ready in My Trips.`);
      onImported(trip);
      setFiles([]);
      if (settings.autoGenerate) {
        onGenerate(trip, musicChoice === 'custom' ? music : null, musicChoice);
      } else {
        onToast('info', 'Auto-generate is off in Settings — open the trip in My Trips and tap “Generate content kit” when ready.');
      }
    } catch (e) {
      setBusy(null);
      onToast('err', e instanceof Error ? e.message : 'Import failed.');
    }
  };

  return (
    <div className="animate-fadeUp max-w-3xl mx-auto">
      <h1 className="font-serif text-3xl sm:text-4xl mb-2">Create from a trip</h1>
      <p className="text-stone-500 mb-6">
        One upload → automatic analysis → a complete Instagram kit:
        <strong className="text-charcoal-900"> three cinematic reels, a carousel, posts and stories</strong>, with captions.
      </p>

      {tplPreview && (
        <div className="fixed inset-0 z-[86] bg-charcoal-900/80 backdrop-blur-sm flex items-center justify-center p-4" role="dialog" aria-label={`${tplPreview.name} template preview`}>
          <div className="card w-full max-w-sm p-5 animate-fadeUp text-center">
            <p className="font-serif text-xl mb-1">{tplPreview.name} preview</p>
            <p className="text-xs text-stone-500 mb-3">Rendered from your selected footage · 6s · template motion, transitions & music included</p>
            {tplPreview.busy ? (
              <div className="py-10">
                <p className="text-sm text-stone-500 animate-pulseSoft mb-4">Rendering preview on this device…</p>
                <button className="btn-ghost" onClick={closePreview}>Cancel preview</button>
              </div>
            ) : (
              <>
                <video src={tplPreview.url!} controls autoPlay playsInline className="w-full rounded-3xl bg-black aspect-[9/16] max-h-[52vh] object-contain mx-auto" />
                <button className="btn-primary w-full mt-4" onClick={closePreview}>Done</button>
              </>
            )}
          </div>
        </div>
      )}

      <ProgressModal
        open={!!busy}
        title={busy?.title ?? ''}
        detail={busy?.detail}
        fraction={busy?.fraction ?? 0}
        onCancel={() => { signalRef.current.cancelled = true; setBusy(null); onToast('info', 'Import cancelled — files already analysed were kept.'); }}
        cancelLabel="Cancel import"
      />

      <div className="card p-5 sm:p-6 space-y-5">
        <UploadZone files={files} setFiles={setFiles} />
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-ivory-100 border border-ivory-200 px-4 py-3">
          <p className="text-sm text-stone-500 flex-1 min-w-[200px]">No photos handy? Try a bundled sample trip — six scenic frames, including a near-duplicate pair so you can watch the curation work.</p>
          <button
            className="btn-ghost !py-2"
            onClick={async () => {
              try {
                const names = ['01-sunset-ridge.png', '02-alpine-dawn.png', '03-green-valley.png', '04-lake-mirror.png', '05-golden-dunes.png', '06-alpine-dawn-burst.png'];
                const loaded: File[] = [];
                for (const n of names) {
                  const res = await fetch(`${import.meta.env.BASE_URL}samples/${n}`);
                  if (!res.ok) throw new Error(`Sample ${n} missing`);
                  const blob = await res.blob();
                  loaded.push(new File([blob], n, { type: 'image/png' }));
                }
                setFiles(loaded);
                if (!name) setName('Sample Journey');
                onToast('ok', 'Sample photos added — tap “Analyse & build my kit” to see the studio work.');
              } catch {
                onToast('err', 'Could not load the sample photos (are you offline with a stale cache?).');
              }
            }}
          >Use sample trip</button>
        </div>

        <div>
          <span className="label">Trip</span>
          <div className="flex gap-2">
            <button onClick={() => setMode('new')} className={`chip !py-2.5 !px-4 transition ${mode === 'new' ? 'bg-charcoal-900 text-white' : 'bg-ivory-200 text-charcoal-800'}`}>New trip</button>
            <button onClick={() => setMode('existing')} disabled={!trips.length} className={`chip !py-2.5 !px-4 transition disabled:opacity-40 ${mode === 'existing' ? 'bg-charcoal-900 text-white' : 'bg-ivory-200 text-charcoal-800'}`}>Add to existing trip</button>
          </div>
        </div>

        {mode === 'new' ? (
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="label" htmlFor="tripName">Trip name</label>
              <input id="tripName" className="input" placeholder="e.g. Ladakh Ride 2025" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="tripLoc">Place label (optional)</label>
              <input id="tripLoc" className="input" placeholder="Only if you want it on your stories/captions" value={location} onChange={(e) => setLocation(e.target.value)} />
              <p className="text-[11px] text-stone-400 mt-1">We never guess locations — what's written here is what's used.</p>
            </div>
          </div>
        ) : (
          <div>
            <label className="label" htmlFor="existingTrip">Existing trip</label>
            <select id="existingTrip" className="input" value={existingId} onChange={(e) => setExistingId(e.target.value)}>
              {trips.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
        )}

        <div>
          <label className="label" htmlFor="styleSel">Creative style</label>
          <select id="styleSel" className="input" value={style} onChange={(e) => setStyle(e.target.value as StylePresetId)}>
            {STYLE_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          <p className="text-[11px] text-stone-400 mt-1">{STYLE_OPTIONS.find((o) => o.id === style)?.hint}</p>
        </div>

        <div>
          <span className="label">Reel template</span>
          <TemplatePicker value={templateId} onChange={setTemplateId} previewUrl={previewUrl} onPreview={(tpl) => void renderTemplatePreview(tpl)} />
          <p className="text-[11px] text-stone-400 mt-1.5">Pick one to preview its look on your first photo — or leave on Auto and the studio matches the template (motion, transitions, titles and music) to your analysed trip.</p>
        </div>

        <div className="rounded-2xl border border-ivory-300 bg-ivory-50 p-4">
          <span className="label">Soundtrack</span>
          <div className="flex flex-wrap gap-2">
            {([
              ['auto', '✨ Auto music — composed for your trip'],
              ['custom', '🎵 My own audio'],
              ['none', '🔇 No music'],
            ] as [MusicMode, string][]).map(([mode, label]) => (
              <button
                key={mode} type="button"
                onClick={() => setMusicChoice(mode)}
                className={`chip !py-2.5 !px-4 transition ${musicChoice === mode ? 'bg-charcoal-900 text-white' : 'bg-white border border-ivory-300 text-charcoal-800'}`}
              >{label}</button>
            ))}
          </div>
          {musicChoice === 'custom' && (
            <div className="flex flex-wrap items-center gap-3 mt-3">
              {!music ? (
                <button className="btn-ghost !py-2" onClick={() => musicRef.current?.click()}>
                  <Music4 className="w-4 h-4" /> Add your own audio file
                </button>
              ) : (
                <span className="chip bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {music.name} · {formatBytes(music.size)}
                  <button aria-label="Remove soundtrack" onClick={() => setMusic(null)} className="hover:text-red-600"><X className="w-3.5 h-3.5" /></button>
                </span>
              )}
            </div>
          )}
          <input
            ref={musicRef} type="file" accept="audio/*" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) setMusic(f); e.target.value = ''; }}
          />
          <p className="text-xs text-stone-400 mt-2">
            {musicChoice === 'auto' && 'An original instrumental is composed on your device to match the template’s mood and tempo — royalty-free, generated fresh for this trip, mixed with fades.'}
            {musicChoice === 'custom' && 'Only music you own or have licensed. Mixed into the reels with soft fades (volume in Settings).'}
            {musicChoice === 'none' && 'Reels will be silent. You can still add music later in Instagram before posting.'}
          </p>
        </div>

        <p className="text-xs text-stone-400 flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          Originals are never modified or deleted. Faces are detected locally (when your browser supports it) and never leave this device.
        </p>

        <button className="btn-accent w-full !py-4 !text-base" disabled={!files.length || !!busy} onClick={start}>
          <Sparkles className="w-5 h-5" />
          {files.length ? `Analyse ${files.length} file${files.length === 1 ? '' : 's'}${settings.autoGenerate ? ' & build my kit' : ''}` : 'Choose files to begin'}
        </button>
      </div>

      {errors.length > 0 && (
        <div className="card p-5 mt-4 !border-red-200 animate-fadeUp">
          <h3 className="font-serif text-lg text-red-700 flex items-center gap-2 mb-2"><TriangleAlert className="w-5 h-5" /> {errors.length} file{errors.length > 1 ? 's' : ''} couldn’t be imported</h3>
          <ul className="space-y-1.5 text-sm">
            {errors.map((e, i) => (
              <li key={i} className="flex gap-2"><span className="font-semibold shrink-0">{e.name}:</span><span className="text-stone-500">{e.message}</span></li>
            ))}
          </ul>
          <p className="text-xs text-stone-400 mt-3 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-emerald-600" /> Everything else was analysed and saved — you can generate now from My Trips.</p>
        </div>
      )}
    </div>
  );
}
