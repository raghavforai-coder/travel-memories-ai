import { ArrowRight, Clapperboard, Image as ImageIcon, LayoutGrid, Lock, Sparkles, Wand2 } from 'lucide-react';
import type { Creation, MediaItem, Trip } from '../types';
import { BlobImg, BlobVideo, EmptyState } from '../components/ui';
import { STYLE_PRESETS } from '../services/grade';

export default function Home({
  trips, media, creations, onCreate, onOpenTrip, onOpenCreations, onOpenTrips,
}: {
  trips: Trip[];
  media: MediaItem[];
  creations: Creation[];
  onCreate: () => void;
  onOpenTrip: (id: string) => void;
  onOpenCreations: () => void;
  onOpenTrips: () => void;
}) {
  const photos = media.filter((m) => m.kind === 'photo').length;
  const videos = media.filter((m) => m.kind === 'video').length;
  const ready = creations.filter((c) => c.status === 'ready');
  const heroMedia = media.filter((m) => m.analysis && m.analysis.score >= 70 && !m.isDuplicateOf).slice(0, 3);

  return (
    <div className="space-y-10 animate-fadeUp">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-[2rem] shadow-lift">
        <div className="absolute inset-0 hero-gradient" />
        {heroMedia[0] && (
          <div className="absolute inset-0 opacity-35">
            <BlobImg blob={heroMedia[0].thumb} alt="" className="w-full h-full object-cover" />
          </div>
        )}
        <div className="relative px-6 py-12 sm:px-12 sm:py-16 text-ivory-50 max-w-2xl">
          <p className="chip bg-white/15 backdrop-blur mb-4"><Lock className="w-3.5 h-3.5" /> 100% on-device · No account · No cloud</p>
          <h1 className="font-serif text-4xl sm:text-5xl leading-[1.08] mb-4">
            Your trips,<br /><em className="text-amber-200">beautifully</em> remembered.
          </h1>
          <p className="text-ivory-100/85 text-base sm:text-lg mb-7 max-w-xl">
            Drop in a trip’s photos and videos. Travel Memories AI analyses every frame locally,
            finds your strongest shots, and automatically crafts cinematic reels, posts, carousels and stories — ready to share.
          </p>
          <div className="flex flex-wrap gap-3">
            <button className="btn-accent !px-7 !py-3.5 !text-base" onClick={onCreate}>
              <Sparkles className="w-5 h-5" /> Upload a trip
            </button>
            {trips.length > 0 && (
              <button className="btn-ghost !bg-white/10 !border-white/25 !text-ivory-50 backdrop-blur hover:!bg-white/20" onClick={onOpenTrips}>
                My Trips <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        {[
          { icon: ImageIcon, label: 'Trips', value: trips.length },
          { icon: LayoutGrid, label: 'Photos analysed', value: photos },
          { icon: Clapperboard, label: 'Videos analysed', value: videos },
          { icon: Wand2, label: 'Creations ready', value: ready.length },
        ].map(({ icon: Icon, label, value }) => (
          <div key={label} className="card p-4 sm:p-5 flex items-center gap-3">
            <span className="w-10 h-10 rounded-2xl bg-ivory-200 flex items-center justify-center text-amber-700 shrink-0"><Icon className="w-5 h-5" /></span>
            <div>
              <p className="font-serif text-2xl leading-none">{value}</p>
              <p className="text-xs text-stone-500 font-semibold mt-1">{label}</p>
            </div>
          </div>
        ))}
      </section>

      {/* How it works */}
      <section>
        <h2 className="font-serif text-2xl sm:text-3xl mb-4">Effortless, from upload to Instagram</h2>
        <div className="grid sm:grid-cols-3 gap-4">
          {[
            { n: '01', t: 'Upload your trip', b: 'Drag a folder or pick from your gallery. Hundreds of files are fine — they’re processed in batches, on your device.' },
            { n: '02', t: 'We analyse & curate', b: 'Sharpness, exposure, dupes, scenes and faces are scored locally. Only your strongest, most varied shots are selected.' },
            { n: '03', t: 'Your kit is ready', b: '15s · 30s · 60s cinematic reels, a carousel, posts and stories — with captions and hashtags. Download and post.' },
          ].map((s) => (
            <div key={s.n} className="card p-6">
              <p className="font-serif italic text-amber-600 text-xl mb-2">{s.n}</p>
              <h3 className="font-semibold mb-1.5">{s.t}</h3>
              <p className="text-sm text-stone-500 leading-relaxed">{s.b}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Creative styles */}
      <section>
        <h2 className="font-serif text-2xl sm:text-3xl mb-4">Seven signature looks</h2>
        <div className="flex gap-3 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
          {Object.values(STYLE_PRESETS).map((p) => (
            <div key={p.id} className="card shrink-0 w-52 p-4">
              <div
                className="h-16 rounded-2xl mb-3"
                style={{
                  background: `linear-gradient(135deg, hsl(${220 - p.hueRotate * 4} 30% ${72 - p.vignette * 30}%), hsl(${38 + p.hueRotate} 65% ${58 - p.fade * 40}%))`,
                  filter: `saturate(${p.saturate / 100}) sepia(${p.sepia / 100})`,
                }}
              />
              <p className="font-serif text-lg leading-tight">{p.name}</p>
              <p className="text-xs text-stone-500 mt-1">{p.tagline}</p>
            </div>
          ))}
        </div>
        <p className="text-xs text-stone-400 mt-2">In automatic mode the studio picks the look your trip deserves — sunset-heavy trips glow cinematic, mountain trips go crisp.</p>
      </section>

      {/* Recent trips */}
      <section>
        <div className="flex items-end justify-between mb-4">
          <h2 className="font-serif text-2xl sm:text-3xl">Recent trips</h2>
          {trips.length > 0 && <button className="text-sm font-bold text-amber-700 hover:underline" onClick={onOpenTrips}>View all</button>}
        </div>
        {trips.length === 0 ? (
          <EmptyState
            icon={<ImageIcon className="w-6 h-6" />}
            title="No trips yet"
            body="Your first trip is one upload away. Everything happens in this browser — your originals never leave the device."
            action={<button className="btn-primary" onClick={onCreate}><Sparkles className="w-4 h-4" /> Upload your first trip</button>}
          />
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {trips.slice(0, 6).map((trip) => {
              const tripMedia = media.filter((m) => m.tripId === trip.id);
              const cover = tripMedia.find((m) => m.analysis && !m.isDuplicateOf)?.thumb
                ?? tripMedia[0]?.thumb;
              const styleName = trip.resolvedStyle ? STYLE_PRESETS[trip.resolvedStyle].name : trip.style === 'auto' ? 'Auto style' : STYLE_PRESETS[trip.style].name;
              return (
                <button key={trip.id} onClick={() => onOpenTrip(trip.id)} className="card overflow-hidden text-left group hover:shadow-lift transition-shadow">
                  <div className="h-44 bg-ivory-200 overflow-hidden">
                    {cover ? <BlobImg blob={cover} alt={trip.name} className="w-full h-full object-cover group-hover:scale-105 transition duration-500" /> : null}
                  </div>
                  <div className="p-4">
                    <h3 className="font-serif text-xl truncate">{trip.name}</h3>
                    <p className="text-xs text-stone-500 mt-1">
                      {tripMedia.length} items · {styleName}
                      {trip.locationLabel ? ` · ${trip.locationLabel}` : ''}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent creations */}
      {ready.length > 0 && (
        <section>
          <div className="flex items-end justify-between mb-4">
            <h2 className="font-serif text-2xl sm:text-3xl">Latest creations</h2>
            <button className="text-sm font-bold text-amber-700 hover:underline" onClick={onOpenCreations}>All creations</button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {ready.slice(0, 4).map((c) => (
              <div key={c.id} className="card overflow-hidden">
                <div className="aspect-[4/5] bg-ivory-200 overflow-hidden">
                  {c.kind.startsWith('reel')
                    ? <BlobVideo blob={c.blob} controls={false} className="w-full h-full object-cover" />
                    : <BlobImg blob={(c.blobs?.[0] ?? c.blob)} alt={c.title} className="w-full h-full object-cover" />}
                </div>
                <p className="p-3 text-xs font-semibold truncate">{c.title}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
