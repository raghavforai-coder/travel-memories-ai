import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Briefcase, Clapperboard, Compass, Home, Plus, Settings as SettingsIcon, Sparkles } from 'lucide-react';
import type { AppSettings, Creation, MediaItem, Trip } from './types';
import { db, getSettings, saveSettings } from './db';
import { generateKit } from './services/generator';
import HomePage from './pages/Home';
import TripsPage from './pages/Trips';
import CreatePage from './pages/Create';
import CreationsPage from './pages/Creations';
import SettingsPage from './pages/Settings';
import { ProgressModal, ToastHost } from './components/ui';

type Page = 'home' | 'trips' | 'create' | 'creations' | 'settings';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

interface GenState { phase: string; detail?: string; fraction: number }

const NAV: { id: Page; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'trips', label: 'My Trips', icon: Briefcase },
  { id: 'create', label: 'Create', icon: Plus },
  { id: 'creations', label: 'My Creations', icon: Clapperboard },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

export default function App() {
  const [page, setPage] = useState<Page>('home');
  const [selectedTrip, setSelectedTrip] = useState<string | null>(null);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [creations, setCreations] = useState<Creation[]>([]);
  const [settings, setSettingsState] = useState<AppSettings | null>(null);
  const [gen, setGen] = useState<GenState | null>(null);
  const [toasts, setToasts] = useState<{ id: number; kind: 'ok' | 'err' | 'info'; text: string }[]>([]);
  const [installEvt, setInstallEvt] = useState<BeforeInstallPromptEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const genSignal = useRef({ cancelled: false });
  const toastId = useRef(0);

  const toast = useCallback((kind: 'ok' | 'err' | 'info', text: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }, []);

  const refresh = useCallback(async () => {
    const [t, m, c, s] = await Promise.all([
      db.trips.toArray(), db.media.toArray(), db.creations.toArray(), getSettings(),
    ]);
    t.sort((a, b) => b.updatedAt - a.updatedAt);
    m.sort((a, b) => a.createdAt - b.createdAt);
    c.sort((a, b) => b.createdAt - a.createdAt);
    setTrips(t); setMedia(m); setCreations(c); setSettingsState(s);
    setLoading(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const onBip = (e: Event) => { e.preventDefault(); setInstallEvt(e as BeforeInstallPromptEvent); };
    window.addEventListener('beforeinstallprompt', onBip);
    return () => window.removeEventListener('beforeinstallprompt', onBip);
  }, []);

  const install = useCallback(async () => {
    if (!installEvt) return;
    await installEvt.prompt();
    const choice = await installEvt.userChoice;
    if (choice.outcome === 'accepted') toast('ok', 'Travel Memories AI is installing — find it on your home screen.');
    setInstallEvt(null);
  }, [installEvt, toast]);

  const saveSettingsCb = useCallback(async (patch: Partial<AppSettings>) => {
    const next = await saveSettings(patch);
    setSettingsState(next);
  }, []);

  const runGenerate = useCallback(async (trip: Trip, music: Blob | null, musicMode?: import('./types').MusicMode) => {
    const s = (await getSettings());
    const freshTrip = (await db.trips.get(trip.id)) ?? trip;
    const freshMedia = await db.media.where('tripId').equals(freshTrip.id).toArray();
    genSignal.current = { cancelled: false };
    setGen({ phase: 'Preparing your kit', fraction: 0, detail: freshTrip.name });
    try {
      const made = await generateKit(freshTrip, freshMedia, s, {
        music, musicMode,
        signal: genSignal.current,
        onProgress: (p) => setGen({ phase: p.phase, fraction: p.fraction, detail: p.detail }),
      });
      const ready = made.filter((c) => c.status === 'ready').length;
      const failed = made.filter((c) => c.status === 'failed').length;
      await refresh();
      setGen(null);
      if (ready) toast('ok', `Your kit for “${trip.name}” is ready — ${ready} creation${ready === 1 ? '' : 's'} in My Creations.${failed ? ` (${failed} couldn’t render on this device — see My Creations.)` : ''}`);
      else toast('err', 'Nothing could be rendered on this device. Details are saved in My Creations.');
      setPage('creations');
    } catch (e) {
      setGen(null);
      await refresh();
      if (e instanceof DOMException && e.name === 'AbortError') {
        toast('info', 'Generation cancelled — anything already rendered was kept in My Creations.');
      } else {
        toast('err', e instanceof Error ? e.message : 'Generation failed.');
      }
    }
  }, [refresh, toast]);

  const go = useCallback((p: Page, tripId?: string) => {
    setPage(p);
    if (tripId !== undefined) setSelectedTrip(tripId);
    if (p === 'trips' && tripId === undefined) setSelectedTrip(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const counts = useMemo(() => ({
    trips: trips.length,
    creations: creations.filter((c) => c.status === 'ready').length,
  }), [trips.length, creations]);

  if (loading || !settings) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center">
        <img src={`${import.meta.env.BASE_URL}icons/icon.svg`} alt="" className="w-20 h-20 rounded-3xl shadow-lift" />
        <p className="font-serif text-2xl">Travel Memories AI</p>
        <p className="text-sm text-stone-500 animate-pulseSoft">Opening your private studio…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-24 lg:pb-0">
      <ToastHost toasts={toasts} dismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
      <ProgressModal
        open={!!gen}
        title={gen?.phase ?? ''}
        detail={gen?.detail}
        fraction={gen?.fraction ?? 0}
        onCancel={() => { genSignal.current.cancelled = true; }}
        cancelLabel="Cancel generation (finished pieces are kept)"
      />

      {/* Desktop sidebar */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 w-72 flex-col bg-charcoal-900 text-ivory-50 z-40">
        <div className="p-6 flex items-center gap-3 border-b border-white/10">
          <img src={`${import.meta.env.BASE_URL}icons/icon.svg`} alt="" className="w-11 h-11 rounded-2xl" />
          <div>
            <p className="font-serif text-lg leading-tight">Travel Memories</p>
            <p className="text-[11px] tracking-[.2em] uppercase text-amber-300/90">AI Studio</p>
          </div>
        </div>
        <nav className="p-4 space-y-1 flex-1" aria-label="Main">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => go(id)}
              className={`w-full flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-semibold transition-all ${
                page === id ? 'bg-amber-600 text-white shadow-glow' : 'text-ivory-200 hover:bg-white/10'
              }`}
            >
              <Icon className="w-5 h-5" /> {label}
              {id === 'trips' && counts.trips > 0 && <span className="ml-auto chip bg-white/15 text-white">{counts.trips}</span>}
              {id === 'creations' && counts.creations > 0 && <span className="ml-auto chip bg-white/15 text-white">{counts.creations}</span>}
            </button>
          ))}
        </nav>
        <div className="p-5 text-xs text-ivory-200/70 leading-relaxed border-t border-white/10">
          <p className="flex gap-2"><Sparkles className="w-4 h-4 text-amber-400 shrink-0" /> 100% on-device. Your photos never leave this browser.</p>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="lg:hidden sticky top-0 z-40 bg-ivory-100/85 backdrop-blur border-b border-ivory-200">
        <div className="flex items-center gap-2.5 px-4 py-3">
          <img src={`${import.meta.env.BASE_URL}icons/icon.svg`} alt="" className="w-9 h-9 rounded-xl" />
          <div className="leading-tight">
            <p className="font-serif">Travel Memories <span className="text-amber-700 italic">AI</span></p>
            <p className="text-[10px] tracking-widest uppercase text-stone-400">Private travel studio</p>
          </div>
          {installEvt && (
            <button onClick={install} className="btn-accent !py-2 !px-3.5 !text-xs ml-auto">Install</button>
          )}
        </div>
      </header>

      <main className="lg:pl-72">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
          {page === 'home' && (
            <HomePage
              trips={trips} media={media} creations={creations}
              onCreate={() => go('create')}
              onOpenTrip={(id) => go('trips', id)}
              onOpenCreations={() => go('creations')}
              onOpenTrips={() => go('trips')}
            />
          )}
          {page === 'trips' && (
            <TripsPage
              trips={trips} media={media} creations={creations}
              selectedId={selectedTrip}
              onSelect={(id) => setSelectedTrip(id)}
              onGenerate={(trip) => void runGenerate(trip, null)}
              onRefresh={() => void refresh()}
              toast={toast}
              onCreate={() => go('create')}
            />
          )}
          {page === 'create' && (
            <CreatePage
              trips={trips} settings={settings}
              onToast={toast}
              onImported={() => undefined}
              onGenerate={(trip, music, mode) => void runGenerate(trip, music, mode)}
              onRefresh={() => void refresh()}
            />
          )}
          {page === 'creations' && (
            <CreationsPage
              trips={trips} creations={creations} media={media} settings={settings}
              onRefresh={() => void refresh()}
              toast={toast}
              onCreate={() => go('create')}
            />
          )}
          {page === 'settings' && (
            <SettingsPage
              settings={settings}
              onSave={(p) => void saveSettingsCb(p)}
              onRefresh={() => void refresh()}
              toast={toast}
              onInstall={() => void install()}
              canInstall={!!installEvt}
            />
          )}

          <footer className="mt-14 text-center text-xs text-stone-400 pb-4">
            <p className="flex items-center justify-center gap-1.5"><Compass className="w-3.5 h-3.5" /> Travel Memories AI — crafted locally, for your memories.</p>
            <p className="mt-1">Browser storage isn’t a permanent backup: keep originals safe and download finished kits.</p>
          </footer>
        </div>
      </main>

      {/* Mobile bottom nav */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-ivory-200 pb-[env(safe-area-inset-bottom)]" aria-label="Main">
        <div className="grid grid-cols-5">
          {NAV.map(({ id, label, icon: Icon }) => {
            const active = page === id;
            const isCreate = id === 'create';
            return (
              <button
                key={id} onClick={() => go(id)}
                className={`relative flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-semibold transition ${
                  active ? 'text-amber-700' : 'text-stone-500'
                }`}
              >
                {isCreate ? (
                  <span className="absolute -top-4 w-11 h-11 rounded-full bg-gradient-to-br from-amber-500 to-amber-700 text-white flex items-center justify-center shadow-glow border-4 border-ivory-100">
                    <Icon className="w-5 h-5" />
                  </span>
                ) : (
                  <Icon className="w-5 h-5" />
                )}
                <span className={isCreate ? 'mt-6' : ''}>{label}</span>
                {id === 'creations' && counts.creations > 0 && (
                  <span className="absolute top-1 right-[22%] chip !px-1.5 !py-0 bg-amber-600 text-white">{counts.creations}</span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
