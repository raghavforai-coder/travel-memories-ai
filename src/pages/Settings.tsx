import { useEffect, useRef, useState } from 'react';
import { AppWindow, Database, Download, HardDrive, Info, ShieldCheck, Trash2, Upload, Zap } from 'lucide-react';
import type { AppSettings, StylePresetId } from '../types';
import { clearAllData, requestPersistence, storageUsage } from '../db';
import { formatBytes } from '../services/exporter';
import { exportBackup, importBackup } from '../services/backup';
import { ffmpegStatus } from '../services/ffmpegEngine';
import { STYLE_PRESETS } from '../services/grade';
import { REEL_TEMPLATES } from '../services/templates';
import type { MusicMode } from '../types';

export default function Settings({
  settings, onSave, onRefresh, toast, onInstall, canInstall,
}: {
  settings: AppSettings;
  onSave: (p: Partial<AppSettings>) => void;
  onRefresh: () => void;
  toast: (k: 'ok' | 'err' | 'info', t: string) => void;
  onInstall: () => void;
  canInstall: boolean;
}) {
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [ffmpeg, setFfmpeg] = useState<{ available: boolean; reason?: string } | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  const refreshUsage = async () => {
    setUsage(await storageUsage());
    try { setPersisted(await navigator.storage?.persisted()); } catch { setPersisted(null); }
  };
  useEffect(() => { void refreshUsage(); }, []);

  const pct = usage?.quota ? Math.min(100, (usage.used / usage.quota) * 100) : 0;

  return (
    <div className="animate-fadeUp max-w-3xl mx-auto space-y-5">
      <div>
        <h1 className="font-serif text-3xl sm:text-4xl mb-2">Settings</h1>
        <p className="text-stone-500">Your studio, your rules. Everything is stored only on this device.</p>
      </div>

      <section className="card p-5 sm:p-6 space-y-4">
        <h2 className="font-serif text-xl flex items-center gap-2"><Zap className="w-5 h-5 text-amber-600" /> Creation defaults</h2>
        <div>
          <label className="label" htmlFor="defStyle">Default creative style</label>
          <select id="defStyle" className="input" value={settings.defaultStyle} onChange={(e) => onSave({ defaultStyle: e.target.value as StylePresetId })}>
            <option value="auto">Automatic — best fit per trip</option>
            {Object.values(STYLE_PRESETS).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="defTemplate">Default reel template</label>
            <select id="defTemplate" className="input" value={settings.defaultTemplate || 'auto'} onChange={(e) => onSave({ defaultTemplate: e.target.value })}>
              <option value="auto">Auto — best fit per trip (recommended)</option>
              {REEL_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name} — {t.motionLabel}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="musicMode">Soundtrack</label>
            <select id="musicMode" className="input" value={settings.musicMode ?? 'auto'} onChange={(e) => onSave({ musicMode: e.target.value as MusicMode })}>
              <option value="auto">Auto — original music composed per template</option>
              <option value="custom">My audio (add per trip in Create)</option>
              <option value="none">No music</option>
            </select>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="reelW">Reel resolution</label>
            <select id="reelW" className="input" value={settings.reelWidth} onChange={(e) => onSave({ reelWidth: Number(e.target.value) })}>
              <option value={720}>720 × 1280 — fast, great on mobile</option>
              <option value={1080}>1080 × 1920 — full Instagram size (slower)</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="reelFps">Render frame rate</label>
            <select id="reelFps" className="input" value={settings.reelFps} onChange={(e) => onSave({ reelFps: Number(e.target.value) })}>
              <option value={24}>24 fps — cinematic film feel</option>
              <option value={30}>30 fps — smooth & standard</option>
            </select>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="expQ">Export quality (bitrate)</label>
          <select id="expQ" className="input" value={settings.exportQuality ?? 'high'} onChange={(e) => onSave({ exportQuality: e.target.value as 'high' | 'balanced' | 'fast' })}>
            <option value="high">High — sharpest detail, larger files (Instagram recommended)</option>
            <option value="balanced">Balanced — good quality, smaller files</option>
            <option value="fast">Fast — smallest files, quickest renders on slow phones</option>
          </select>
          <p className="text-[11px] text-stone-400 mt-1">Codec is MP4/H.264 where your browser supports it, otherwise WebM — the app tells you which you got on every reel.</p>
        </div>
        <div>
          <label className="label" htmlFor="vol">Soundtrack volume · {Math.round(settings.musicVolume * 100)}%</label>
          <input id="vol" type="range" min={0} max={1} step={0.05} value={settings.musicVolume} onChange={(e) => onSave({ musicVolume: Number(e.target.value) })} className="w-full range-accent" />
        </div>
        <label className="flex items-center justify-between gap-3 rounded-2xl bg-ivory-100 border border-ivory-200 px-4 py-3 cursor-pointer">
          <span className="text-sm font-medium">Automatically build the full kit after analysing an upload</span>
          <input type="checkbox" checked={settings.autoGenerate} onChange={(e) => onSave({ autoGenerate: e.target.checked })} className="w-5 h-5 range-accent" />
        </label>
        <label className="flex items-center justify-between gap-3 rounded-2xl bg-ivory-100 border border-ivory-200 px-4 py-3 cursor-pointer">
          <span className="text-sm font-medium">Keep original clip audio in reels <span className="text-stone-400 font-normal">(ducked low under the soundtrack; turn off for silent clips)</span></span>
          <input type="checkbox" checked={settings.originalAudio !== false} onChange={(e) => onSave({ originalAudio: e.target.checked })} className="w-5 h-5 range-accent" />
        </label>
        <p className="text-xs text-stone-400">Reels render in real time (a 60s reel takes ~60s + prep) because they’re captured live on your device — no servers involved.</p>
      </section>

      <section className="card p-5 sm:p-6 space-y-3">
        <h2 className="font-serif text-xl flex items-center gap-2"><HardDrive className="w-5 h-5 text-amber-600" /> Storage on this device</h2>
        <div className="h-3 rounded-full bg-ivory-200 overflow-hidden">
          <div className="h-full bg-gradient-to-r from-amber-500 to-amber-700 rounded-full transition-all" style={{ width: `${Math.max(pct, usage?.used ? 2 : 0)}%` }} />
        </div>
        <p className="text-sm text-stone-500">
          {usage ? <>{formatBytes(usage.used)} used{usage.quota ? ` of ~${formatBytes(usage.quota)} available` : ''}</> : 'Measuring…'}
          {persisted != null && <> · Persistent storage: <strong className={persisted ? 'text-emerald-700' : 'text-amber-700'}>{persisted ? 'granted' : 'not granted yet'}</strong></>}
        </p>
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost !py-2" onClick={async () => {
            const ok = await requestPersistence();
            setPersisted(ok);
            toast(ok ? 'ok' : 'info', ok ? 'Persistent storage granted — your trips are safer from automatic eviction.' : 'The browser didn’t grant persistence (common on mobile). Download finished kits regularly.');
          }}>
            <Database className="w-4 h-4" /> Request persistent storage
          </button>
          <button className="btn-ghost !py-2" onClick={refreshUsage}>Refresh usage</button>
        </div>
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-2xl px-3.5 py-2.5 flex gap-2">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          Browser storage is not a permanent backup. Keep originals in your camera/photos app, and download finished reels &amp; kits to your files.
        </p>
      </section>

      <section className="card p-5 sm:p-6 space-y-3">
        <h2 className="font-serif text-xl flex items-center gap-2"><AppWindow className="w-5 h-5 text-amber-600" /> Install &amp; offline</h2>
        <p className="text-sm text-stone-500">
          Install Travel Memories AI for full-screen, offline use after the first load.
          {canInstall ? ' It looks installable right now:' : ' On iPhone: Share → “Add to Home Screen”. On Android/desktop Chrome: look for the install icon in the address bar.'}
        </p>
        {canInstall && (
          <button className="btn-primary !py-2.5" onClick={onInstall}><Download className="w-4 h-4" /> Install app</button>
        )}
        <div className="rounded-2xl bg-ivory-100 border border-ivory-200 p-3.5 text-sm space-y-1.5">
          <p className="font-semibold flex items-center gap-2"><Zap className="w-4 h-4 text-amber-700" /> FFmpeg.wasm engine check</p>
          {ffmpeg == null ? (
            <button className="btn-ghost !py-2" onClick={async () => setFfmpeg(await ffmpegStatus())}>Check FFmpeg.wasm availability</button>
          ) : ffmpeg.available ? (
            <p className="text-emerald-700">FFmpeg.wasm core loaded successfully on this device/browser.</p>
          ) : (
            <p className="text-stone-500">{ffmpeg.reason}</p>
          )}
          <p className="text-xs text-stone-400">Reels are rendered by the built-in cinematic engine (Canvas + MediaRecorder), which produces the same vertical MP4/WebM everywhere — including iPhone Safari where FFmpeg.wasm can’t run.</p>
        </div>
      </section>

      <section className="card p-5 sm:p-6 space-y-3">
        <h2 className="font-serif text-xl flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-emerald-600" /> Privacy &amp; backups</h2>
        <p className={`text-sm rounded-2xl px-3.5 py-2.5 border ${online ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
          {online
            ? '● You are online. The app itself needs the network only for its first load — after that it works fully offline, and your media is never transmitted anywhere.'
            : '● You are OFFLINE — and the studio still works: import, analysis, editing and export all run locally.'}
        </p>
        <ul className="text-sm text-stone-500 space-y-1.5 list-disc pl-5">
          <li>No account, no servers, no tracking. Media never leaves this device. (Note: browser storage is private to this browser profile, but it is not encrypted — anyone with access to your unlocked device/profile could open the app.)</li>
          <li>Face detection runs locally via your browser (when supported) and face data is never stored or sent anywhere.</li>
          <li>Captions only use dates/places present in your files or typed by you — never invented.</li>
        </ul>
        <label className="flex items-center justify-between gap-3 rounded-2xl bg-ivory-100 border border-ivory-200 px-4 py-3 cursor-pointer">
          <span className="text-sm font-medium">Keep GPS coordinates from photos <span className="text-stone-400 font-normal">(off = location coordinates are never stored, shown, or included in exports/backups)</span></span>
          <input type="checkbox" checked={settings.keepGps !== false} onChange={(e) => onSave({ keepGps: e.target.checked })} className="w-5 h-5 range-accent" />
        </label>
        <div className="flex flex-wrap gap-2 pt-1">
          <button className="btn-ghost !py-2" onClick={async () => { await exportBackup(); toast('ok', 'Backup downloaded (trip & analysis metadata — media binaries stay private by design).'); }}>
            <Download className="w-4 h-4" /> Export project backup
          </button>
          <button className="btn-ghost !py-2" onClick={() => importRef.current?.click()}>
            <Upload className="w-4 h-4" /> Import backup
          </button>
          <input
            ref={importRef} type="file" accept="application/json" className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const r = await importBackup(f);
                onRefresh();
                toast('ok', `Backup restored: ${r.trips} trips, ${r.media} media records, ${r.creations} creations (re-import originals to regenerate files).`);
              } catch (err) {
                toast('err', err instanceof Error ? err.message : 'That backup file couldn’t be read.');
              }
            }}
          />
        </div>
      </section>

      <section className="card p-5 sm:p-6 !border-red-200 space-y-3">
        <h2 className="font-serif text-xl text-red-700 flex items-center gap-2"><Trash2 className="w-5 h-5" /> Clear everything</h2>
        <p className="text-sm text-stone-500">Removes all trips, media and creations stored in this browser. This cannot be undone.</p>
        {confirmClear ? (
          <div className="flex gap-2">
            <button className="btn-primary !bg-red-700 hover:!bg-red-800" onClick={async () => { await clearAllData(); setConfirmClear(false); onRefresh(); void refreshUsage(); toast('ok', 'All local data cleared.'); }}>Yes, delete everything</button>
            <button className="btn-ghost" onClick={() => setConfirmClear(false)}>Cancel</button>
          </div>
        ) : (
          <button className="btn-ghost !text-red-700 !border-red-200" onClick={() => setConfirmClear(true)}>Clear all application data</button>
        )}
      </section>
    </div>
  );
}
