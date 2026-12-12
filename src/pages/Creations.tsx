import { useMemo, useState } from 'react';
import { Clapperboard, Download, Images, LayoutGrid, Music4, Share2, SlidersHorizontal, Sparkles, Trash2, TriangleAlert } from 'lucide-react';
import JSZip from 'jszip';
import type { AppSettings, Creation, CreationKind, MediaItem, Trip } from '../types';
import SceneEditor from '../components/SceneEditor';
import { BlobImg, BlobVideo, CopyBtn, EmptyState, IconBtn } from '../components/ui';
import { creationFilename, downloadBlob, formatBytes, shareBlob } from '../services/exporter';
import { db } from '../db';
import { STYLE_PRESETS } from '../services/grade';
import { TEMPLATE_MAP } from '../services/templates';

const KIND_META: Record<CreationKind, { label: string; icon: typeof Clapperboard }> = {
  'reel-15': { label: '15s Reel', icon: Clapperboard },
  'reel-30': { label: '30s Reel', icon: Clapperboard },
  'reel-60': { label: '60s Reel', icon: Clapperboard },
  post: { label: 'Posts', icon: LayoutGrid },
  carousel: { label: 'Carousel', icon: Images },
  'story-set': { label: 'Stories', icon: Sparkles },
};

async function downloadCreation(c: Creation): Promise<void> {
  if (c.blob && !c.blobs?.length) {
    downloadBlob(c.blob, creationFilename(c));
    return;
  }
  const blobs = c.blobs ?? [];
  if (blobs.length === 1) { downloadBlob(blobs[0], creationFilename(c)); return; }
  const zip = new JSZip();
  blobs.forEach((b, i) => zip.file(`${c.title.replace(/[^\w\- ]+/g, '')}-${i + 1}.jpg`, b));
  zip.file('caption.txt', `${c.caption}\n\n${c.hashtags.map((h) => `#${h}`).join(' ')}`);
  const blob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(blob, `${c.title.replace(/[^\w\- ]+/g, '-').trim() || 'creation'}.zip`);
}

function CreationCard({
  c, tripName, onDelete, onEdit, toast,
}: {
  c: Creation; tripName: string; onDelete: () => void; onEdit?: () => void;
  toast: (k: 'ok' | 'err' | 'info', t: string) => void;
}) {
  const [showCaption, setShowCaption] = useState(false);
  const Meta = KIND_META[c.kind];
  const size = (c.blob?.size ?? 0) + (c.blobs?.reduce((s, b) => s + b.size, 0) ?? 0);
  const fullCaption = `${c.caption}\n\n${c.hashtags.map((h) => `#${h}`).join(' ')}`;

  if (c.status === 'failed') {
    return (
      <div className="card p-5 !border-red-200">
        <p className="flex items-center gap-2 font-semibold text-red-700"><TriangleAlert className="w-4 h-4" /> {c.title} didn’t render</p>
        <p className="text-sm text-stone-500 mt-1.5">{c.error}</p>
        <button className="btn-ghost !py-2 mt-3 !text-red-600 !border-red-200" onClick={onDelete}><Trash2 className="w-4 h-4" /> Dismiss</button>
      </div>
    );
  }

  const isReel = c.kind.startsWith('reel');
  const previewBlob = c.blobs?.[0] ?? c.blob;
  const count = c.blobs?.length ?? 1;

  return (
    <article className="card overflow-hidden flex flex-col animate-fadeUp">
      <div className={`relative bg-charcoal-900 ${isReel ? 'aspect-[9/16] max-h-[520px] w-full' : c.kind === 'story-set' ? 'aspect-[9/16] max-h-[520px] w-full' : 'aspect-[4/5]'}`}>
        {isReel
          ? <BlobVideo blob={c.blob} className="absolute inset-0 w-full h-full object-cover" />
          : <BlobImg blob={previewBlob} alt={c.title} className="absolute inset-0 w-full h-full object-cover" />}
        <span className="chip bg-black/55 text-white backdrop-blur absolute top-3 left-3">
          <Meta.icon className="w-3.5 h-3.5" /> {Meta.label}{count > 1 ? ` · ${count} files` : ''}
        </span>
        {count > 1 && !isReel && (
          <span className="chip bg-black/55 text-white backdrop-blur absolute top-3 right-3">+{count - 1}</span>
        )}
        <div className="absolute top-3 right-3 flex gap-1.5" style={count > 1 && !isReel ? { top: 44 } : undefined}>
          <IconBtn title="Share" onClick={async () => {
            const b = previewBlob;
            if (!b) return;
            const ok = await shareBlob(b, creationFilename(c), c.title);
            if (!ok) toast('info', 'System sharing isn’t available here — use Download instead.');
          }}><Share2 className="w-4 h-4" /></IconBtn>
          <IconBtn title="Delete creation" danger onClick={onDelete}><Trash2 className="w-4 h-4" /></IconBtn>
        </div>
      </div>

      <div className="p-4 flex flex-col gap-2 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-serif text-lg leading-tight">{c.title}</h3>
        </div>
        <p className="text-xs text-stone-500">
          {tripName} · {STYLE_PRESETS[c.style].name} · {c.width}×{c.height} · {formatBytes(size)}
          {c.templateId && TEMPLATE_MAP[c.templateId] && <span className="ml-2 font-semibold text-charcoal-800">· {TEMPLATE_MAP[c.templateId].name}</span>}
          {c.hasMusic && (
            <span className="inline-flex items-center gap-1 ml-2 text-amber-700 font-semibold">
              <Music4 className="w-3 h-3" /> {c.musicSource === 'generated' ? 'composed soundtrack' : 'your soundtrack'}
            </span>
          )}
        </p>
        {showCaption ? (
          <div className="text-sm bg-ivory-100 border border-ivory-200 rounded-2xl p-3 whitespace-pre-wrap">{fullCaption}</div>
        ) : (
          <p className="text-sm text-stone-600 line-clamp-2">{c.caption || 'No caption — add one when posting.'}</p>
        )}
        <div className="flex flex-wrap gap-2 mt-auto pt-2">
          <button className="btn-primary !py-2.5 !px-4 text-xs" onClick={() => downloadCreation(c).catch(() => toast('err', 'Download failed — the file may have been evicted by the browser.'))}>
            <Download className="w-4 h-4" /> {count > 1 ? 'Download all' : 'Download'}
          </button>
          <CopyBtn text={fullCaption} />
          <button className="btn-ghost !py-2 !px-3.5 text-xs" onClick={() => setShowCaption((v) => !v)}>
            {showCaption ? 'Hide text' : 'Caption & tags'}
          </button>
          {isReel && onEdit && (
            <button className="btn-ghost !py-2 !px-3.5 text-xs !border-amber-300 !text-amber-800" onClick={onEdit}>
              <SlidersHorizontal className="w-3.5 h-3.5" /> Edit scenes
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

export default function Creations({
  trips, creations, media, settings, onRefresh, toast, onCreate,
}: {
  trips: Trip[];
  creations: Creation[];
  media: MediaItem[];
  settings: AppSettings;
  onRefresh: () => void;
  toast: (k: 'ok' | 'err' | 'info', t: string) => void;
  onCreate: () => void;
}) {
  const [filter, setFilter] = useState<'all' | CreationKind>('all');
  const [editing, setEditing] = useState<Creation | null>(null);
  const grouped = useMemo(() => {
    const map = new Map<string, Creation[]>();
    for (const c of creations) {
      if (filter !== 'all' && c.kind !== filter) continue;
      const arr = map.get(c.tripId) ?? [];
      arr.push(c);
      map.set(c.tripId, arr);
    }
    return [...map.entries()].sort((a, b) => {
      const ta = trips.find((t) => t.id === a[0])?.createdAt ?? 0;
      const tb = trips.find((t) => t.id === b[0])?.createdAt ?? 0;
      return tb - ta;
    });
  }, [creations, filter, trips]);

  if (!creations.length) {
    return (
      <EmptyState
        icon={<Sparkles className="w-6 h-6" />}
        title="No creations yet"
        body="Upload a trip in Create and your reels, carousel, posts and stories will appear here — real rendered files, ready to download."
        action={<button className="btn-primary" onClick={onCreate}><Sparkles className="w-4 h-4" /> Create your first kit</button>}
      />
    );
  }

  return (
    <div className="animate-fadeUp">
      <h1 className="font-serif text-3xl sm:text-4xl mb-2">My Creations</h1>
      <p className="text-stone-500 mb-5">Rendered on this device and stored locally. Tap download to save each file to your phone or computer.</p>

      <div className="flex gap-2 mb-6 overflow-x-auto no-scrollbar">
        {([['all', 'Everything'], ['reel-15', '15s Reels'], ['reel-30', '30s Reels'], ['reel-60', '60s Reels'], ['carousel', 'Carousels'], ['post', 'Posts'], ['story-set', 'Stories']] as const).map(([v, label]) => (
          <button
            key={v} onClick={() => setFilter(v)}
            className={`chip !py-2 !px-4 shrink-0 transition ${filter === v ? 'bg-charcoal-900 text-white' : 'bg-white border border-ivory-300 text-charcoal-800'}`}
          >{label}</button>
        ))}
      </div>

      {grouped.map(([tripId, items]) => {
        const trip = trips.find((t) => t.id === tripId);
        return (
          <section key={tripId} className="mb-10">
            <h2 className="font-serif text-2xl mb-4">{trip?.name ?? 'Trip'}</h2>
            <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {items.map((c) => (
                <CreationCard
                  key={c.id} c={c} tripName={trip?.name ?? ''}
                  toast={toast}
                  onEdit={c.kind.startsWith('reel') ? () => setEditing(c) : undefined}
                  onDelete={async () => { await db.creations.delete(c.id); onRefresh(); toast('ok', 'Creation deleted.'); }}
                />
              ))}
            </div>
          </section>
        );
      })}
      {grouped.length === 0 && <EmptyState icon={<Images className="w-6 h-6" />} title="Nothing matches this filter" body="Try a different category above." />}
      {editing && (
        <SceneEditor
          creation={editing}
          tripMedia={media.filter((m) => m.tripId === editing.tripId)}
          settings={settings}
          onClose={() => setEditing(null)}
          onSaved={() => { onRefresh(); setEditing(null); }}
          onDraft={() => onRefresh()}
          toast={toast}
        />
      )}
    </div>
  );
}
