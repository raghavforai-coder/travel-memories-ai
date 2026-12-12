import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Calendar, Camera, Clapperboard, Copy, Download, MapPin, Sparkles, Trash2, Wand2 } from 'lucide-react';
import type { Creation, MediaItem, Trip } from '../types';
import MediaTile from '../components/MediaTile';
import { BlobImg, EmptyState } from '../components/ui';
import { db, deleteTripCascade } from '../db';
import { downloadTripZip, formatBytes } from '../services/exporter';
import { STYLE_PRESETS } from '../services/grade';
import { REEL_TEMPLATES, TEMPLATE_MAP, pickTemplate } from '../services/templates';
import { planKitMedia } from '../services/selection';
import { formatTripDate } from '../services/caption';

export default function Trips({
  trips, media, creations, selectedId, onSelect, onGenerate, onRefresh, toast, onCreate,
}: {
  trips: Trip[];
  media: MediaItem[];
  creations: Creation[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onGenerate: (trip: Trip) => void;
  onRefresh: () => void;
  toast: (kind: 'ok' | 'err' | 'info', text: string) => void;
  onCreate: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [filter, setFilter] = useState<'all' | 'photo' | 'video' | ' dupes'>('all');
  const [viewMode, setViewMode] = useState<'gallery' | 'timeline'>('gallery');
  const [visibleCount, setVisibleCount] = useState(48);
  useEffect(() => { setVisibleCount(48); }, [selectedId, filter, viewMode]);
  const selected = trips.find((t) => t.id === selectedId) ?? null;

  const tripMedia = useMemo(
    () => (selected ? media.filter((m) => m.tripId === selected.id) : []),
    [media, selected],
  );
  const tripCreations = useMemo(
    () => (selected ? creations.filter((c) => c.tripId === selected.id) : []),
    [creations, selected],
  );

  if (!selected) {
    return (
      <div className="animate-fadeUp">
        <h1 className="font-serif text-3xl sm:text-4xl mb-2">My Trips</h1>
        <p className="text-stone-500 mb-6">Every journey you’ve brought to the studio.</p>
        {trips.length === 0 ? (
          <EmptyState
            icon={<Camera className="w-6 h-6" />}
            title="Nothing here yet"
            body="Upload your first trip and it will live here — analysed, curated and ready to become content."
            action={<button className="btn-primary" onClick={onCreate}><Sparkles className="w-4 h-4" /> Upload a trip</button>}
          />
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {trips.map((trip) => {
              const items = media.filter((m) => m.tripId === trip.id);
              const nReady = creations.filter((c) => c.tripId === trip.id && c.status === 'ready').length;
              const cover = items.find((m) => m.analysis && !m.isDuplicateOf)?.thumb ?? items[0]?.thumb;
              return (
                <button key={trip.id} onClick={() => onSelect(trip.id)} className="card overflow-hidden text-left group hover:shadow-lift transition-shadow">
                  <div className="h-48 bg-ivory-200 overflow-hidden relative">
                    {cover && <BlobImg blob={cover} alt={trip.name} className="w-full h-full object-cover group-hover:scale-105 transition duration-500" />}
                    {nReady > 0 && <span className="chip bg-black/55 text-white absolute top-3 left-3 backdrop-blur">{nReady} creations</span>}
                  </div>
                  <div className="p-4">
                    <h3 className="font-serif text-xl truncate">{trip.name}</h3>
                    <p className="text-xs text-stone-500 mt-1">
                      {items.filter((m) => m.kind === 'photo').length} photos · {items.filter((m) => m.kind === 'video').length} videos · {formatBytes(items.reduce((s, m) => s + m.size, 0))}
                    </p>
                    {trip.locationLabel && <p className="text-xs text-stone-500 flex items-center gap-1 mt-1"><MapPin className="w-3 h-3" /> {trip.locationLabel}</p>}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const visible = tripMedia.filter((m) =>
    filter === 'all' ? true : filter === 'photo' ? m.kind === 'photo' : filter === 'video' ? m.kind === 'video' : !!m.isDuplicateOf,
  );
  const dupes = tripMedia.filter((m) => m.isDuplicateOf).length;
  const best = [...tripMedia].filter((m) => m.analysis && !m.isDuplicateOf).sort((x, y) => (y.analysis?.score ?? 0) - (x.analysis?.score ?? 0))[0];
  const styleName = selected.resolvedStyle
    ? STYLE_PRESETS[selected.resolvedStyle].name
    : selected.style === 'auto' ? 'Auto (chosen at generation)' : STYLE_PRESETS[selected.style].name;
  const autoPick = tripMedia.length ? pickTemplate(tripMedia) : null;
  const effectiveTemplateId = selected.templateId && selected.templateId !== 'auto'
    ? selected.templateId
    : (selected.resolvedTemplateId ?? autoPick?.template.id);

  return (
    <div className="animate-fadeUp">
      <button onClick={() => { onSelect(null); setConfirmDelete(false); }} className="btn-ghost !py-2 mb-4">
        <ArrowLeft className="w-4 h-4" /> All trips
      </button>

      <div className="card p-5 sm:p-6 mb-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-serif text-3xl">{selected.name}</h1>
            <p className="text-sm text-stone-500 mt-1 flex flex-wrap gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1"><Camera className="w-3.5 h-3.5" /> {tripMedia.filter((m) => m.kind === 'photo').length} photos</span>
              <span className="inline-flex items-center gap-1"><Clapperboard className="w-3.5 h-3.5" /> {tripMedia.filter((m) => m.kind === 'video').length} videos</span>
              <span className="inline-flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> {formatTripDate(selected, tripMedia) ?? 'Date not in metadata'}</span>
              {selected.locationLabel && <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> {selected.locationLabel}</span>}
            </p>
            <p className="text-sm mt-2"><span className="chip bg-amber-100 text-amber-800">{styleName}</span>
              <span className="chip bg-ivory-200 text-stone-600 ml-2">{formatBytes(tripMedia.reduce((s, m) => s + m.size, 0))} on this device</span>
              {dupes > 0 && <span className="chip bg-ivory-200 text-stone-600 ml-2"><Copy className="w-3 h-3" /> {dupes} duplicates set aside</span>}
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <label htmlFor="tripTemplate" className="text-xs font-bold uppercase tracking-widest text-stone-500">Reel template</label>
              <select
                id="tripTemplate"
                className="!w-auto !py-2 !px-3 rounded-full border border-ivory-300 bg-white text-sm font-semibold"
                value={selected.templateId ?? 'auto'}
                onChange={async (e) => {
                  const v = e.target.value;
                  await db.trips.update(selected.id, { templateId: v });
                  onRefresh();
                  toast('ok', v === 'auto' ? 'Template set to Auto — the best fit will be picked at generation.' : `Template set to ${TEMPLATE_MAP[v]?.name}. Generate to preview it in motion.`);
                }}
              >
                <option value="auto">Auto — best fit for this trip</option>
                {REEL_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name} — {t.motionLabel}</option>)}
              </select>
              {effectiveTemplateId && TEMPLATE_MAP[effectiveTemplateId] && (
                <span className="chip bg-charcoal-900 text-white">{TEMPLATE_MAP[effectiveTemplateId].name} template</span>
              )}
            </div>
            {(!selected.templateId || selected.templateId === 'auto') && autoPick && (
              <p className="text-xs text-stone-400 mt-1.5">{autoPick.reason}</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn-accent" onClick={() => onGenerate(selected)}>
              <Wand2 className="w-4 h-4" /> Generate content kit
            </button>
            {tripCreations.some((c) => c.status === 'ready') && (
              <button
                className="btn-ghost"
                onClick={async () => {
                  try { await downloadTripZip(selected.id, selected.name); toast('ok', 'Your full Instagram kit is downloading as a ZIP.'); }
                  catch (e) { toast('err', e instanceof Error ? e.message : 'ZIP export failed.'); }
                }}
              >
                <Download className="w-4 h-4" /> Download all
              </button>
            )}
          </div>
        </div>
        {best && (
          <p className="text-sm text-stone-500 mt-4">
            Top-rated shot: <strong className="text-charcoal-900">{best.name}</strong> · score {best.analysis?.score}
            {best.analysis?.faces ? ` · ${best.analysis.faces} face${best.analysis.faces > 1 ? 's' : ''} detected locally` : ''}
          </p>
        )}
      </div>

      {tripMedia.some((m) => m.analysis) && (() => {
        const plan = planKitMedia(tripMedia.filter((m) => m.analysis && !m.isDuplicateOf));
        const ranked = autoPick ? [...autoPick.scores].sort((a, b) => b.score - a.score).map((s) => TEMPLATE_MAP[s.id]).filter(Boolean) : [];
        const explicit = selected.templateId && selected.templateId !== 'auto' ? TEMPLATE_MAP[selected.templateId] : null;
        const t15 = explicit ?? ranked[0];
        const t30 = explicit ?? ranked[1] ?? ranked[0];
        const t60 = explicit ?? ranked[2] ?? ranked[1] ?? ranked[0];
        const rows: [string, string][] = [
          ['15s Reel', `${plan.reel15.length} shots · ${t15?.name ?? ''} template`],
          ['30s Reel', `${plan.reel30.length} shots · ${t30?.name ?? ''} template (different edit)`],
          ['60s Reel', `${plan.reel60.length} shots · ${t60?.name ?? ''} template, full story (different edit)`],
          ['Carousel', `${plan.carousel.length} unique photos`],
          ['Posts', `${plan.posts.length} unique photos (4:5 + 1:1)`],
          ['Stories', `${plan.stories.length} unique frames`],
        ];
        return (
          <div className="card p-5 mb-5">
            <h3 className="font-serif text-xl mb-1">Your kit plan</h3>
            <p className="text-xs text-stone-500 mb-3">Segregated automatically — carousel, posts and stories use <strong>different photos</strong>; reels take the remaining best shots plus your videos. Nothing repeats across formats when your trip has enough shots.</p>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {rows.map(([k, v]) => (
                <div key={k} className="rounded-2xl bg-ivory-100 border border-ivory-200 px-3.5 py-2.5">
                  <p className="text-sm font-bold">{k}</p>
                  <p className="text-xs text-stone-500">{v}</p>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      <div className="flex gap-2 mb-4 overflow-x-auto no-scrollbar items-center">
        {([['all', 'All media'], ['photo', 'Photos'], ['video', 'Videos'], [' dupes', 'Duplicates']] as const).map(([v, label]) => (
          <button
            key={v}
            onClick={() => setFilter(v)}
            className={`chip !py-2 !px-4 shrink-0 transition ${filter === v ? 'bg-charcoal-900 text-white' : 'bg-white border border-ivory-300 text-charcoal-800'}`}
          >{label}</button>
        ))}
        <span className="ml-auto flex gap-1.5 shrink-0">
          {([['gallery', 'Gallery'], ['timeline', 'Timeline']] as const).map(([v, label]) => (
            <button
              key={v}
              onClick={() => setViewMode(v)}
              className={`chip !py-2 !px-3.5 transition ${viewMode === v ? 'bg-amber-600 text-white' : 'bg-white border border-ivory-300 text-charcoal-800'}`}
            >{label}</button>
          ))}
        </span>
      </div>

      {visible.length === 0 ? (
        <EmptyState icon={<Camera className="w-6 h-6" />} title="Nothing in this view" body="Try another filter, or add more media from the Create tab." />
      ) : viewMode === 'timeline' ? (
        <div className="space-y-6">
          {(() => {
            const groups = new Map<string, MediaItem[]>();
            for (const m of visible) {
              const key = m.takenAt ? new Date(m.takenAt).toDateString() : 'No date in metadata';
              const arr = groups.get(key) ?? [];
              arr.push(m);
              groups.set(key, arr);
            }
            const sorted = [...groups.entries()].sort((a, b) => {
              const ta = a[0] === 'No date in metadata' ? Infinity : new Date(a[0]).getTime();
              const tb = b[0] === 'No date in metadata' ? Infinity : new Date(b[0]).getTime();
              return ta - tb;
            });
            return sorted.map(([day, items]) => (
              <section key={day}>
                <h3 className="font-serif text-lg mb-2 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-amber-700" />
                  {day === 'No date in metadata' ? day : new Date(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}
                  <span className="chip bg-ivory-200 text-stone-600">{items.length}</span>
                </h3>
                <div className="flex gap-3 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
                  {items.sort((x, y) => (x.takenAt ?? x.createdAt) - (y.takenAt ?? y.createdAt)).map((m) => (
                    <div key={m.id} className="shrink-0 w-36">
                      <div className="relative rounded-2xl overflow-hidden bg-ivory-200 shadow-soft">
                        <BlobImg blob={m.thumb} alt={m.name} className="w-full h-44 object-cover" />
                        {m.favorite && <span className="chip absolute top-2 left-2 bg-amber-500 text-white">★</span>}
                      </div>
                      <p className="text-[11px] font-semibold truncate mt-1.5">{m.name}</p>
                      <p className="text-[11px] text-stone-500">
                        {m.analysis?.scene ?? 'scene'}{m.analysis?.memoryScore != null ? ` · ♥${m.analysis.memoryScore}` : ''}
                        {m.takenAt ? ` · ${new Date(m.takenAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            ));
          })()}
        </div>
      ) : (
        <>
        <div className="masonry">
          {visible.slice(0, visibleCount).map((m) => (
            <MediaTile
              key={m.id} item={m}
              onToggleFavorite={async (item) => {
                await db.media.update(item.id, { favorite: !item.favorite });
                onRefresh();
                toast('ok', item.favorite ? 'Removed from favourites.' : '★ Starred — this moment will be featured in your reels.');
              }}
            />
          ))}
        </div>
        {visible.length > visibleCount && (
          <button className="btn-ghost w-full mt-2" onClick={() => setVisibleCount((c) => c + 48)}>
            Show more ({visible.length - visibleCount} remaining)
          </button>
        )}
        </>
      )}

      <div className="card p-5 mt-6 !border-red-200">
        <h3 className="font-serif text-xl text-red-700 mb-1">Danger zone</h3>
        <p className="text-sm text-stone-500 mb-3">Deletes this trip, its media and all generated files from this device. Your originals on your phone/camera are untouched.</p>
        {confirmDelete ? (
          <div className="flex gap-2">
            <button
              className="btn-primary !bg-red-700 hover:!bg-red-800"
              onClick={async () => { await deleteTripCascade(selected.id); onSelect(null); onRefresh(); toast('ok', 'Trip deleted from this device.'); }}
            >Yes, delete everything</button>
            <button className="btn-ghost" onClick={() => setConfirmDelete(false)}>Keep it</button>
          </div>
        ) : (
          <button className="btn-ghost !text-red-700 !border-red-200" onClick={() => setConfirmDelete(true)}>
            <Trash2 className="w-4 h-4" /> Delete trip
          </button>
        )}
      </div>
    </div>
  );
}
