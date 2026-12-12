import { Clapperboard, Copy, Droplets, Heart, Mountain, PersonStanding, Star, Sun, Sunset, Building2, Trees, Waves, Route, Home as HomeIcon, Sparkles } from 'lucide-react';
import type { MediaItem } from '../types';
import { BlobImg, ScoreBadge } from './ui';

const SCENE_ICON: Record<string, typeof Sun> = {
  sunset: Sunset, mountain: Mountain, nature: Trees, city: Building2,
  people: PersonStanding, water: Waves, road: Route, indoor: HomeIcon,
};
const SCENE_LABEL: Record<string, string> = {
  sunset: 'Sunset', mountain: 'Mountains', nature: 'Nature', city: 'City',
  people: 'People', water: 'Water', road: 'Road', indoor: 'Indoor',
};

export default function MediaTile({ item, onToggleFavorite }: { item: MediaItem; onToggleFavorite?: (item: MediaItem) => void }) {
  const a = item.analysis;
  const SceneIcon = a ? (SCENE_ICON[a.scene] ?? Sparkles) : Sparkles;
  return (
    <figure className="group relative rounded-3xl overflow-hidden bg-ivory-200 shadow-soft">
      <BlobImg blob={item.thumb} alt={item.name} className="w-full h-auto block transition duration-500 group-hover:scale-[1.03]" />
      {item.kind === 'video' && (
        <span className="absolute top-2 left-2 chip bg-black/55 text-white backdrop-blur">
          <Clapperboard className="w-3.5 h-3.5" />
          {item.duration ? `${Math.round(item.duration)}s` : 'Video'}
        </span>
      )}
      {onToggleFavorite && (
        <button
          onClick={() => onToggleFavorite(item)}
          aria-label={item.favorite ? 'Remove from favourites' : 'Mark as favourite moment'}
          title={item.favorite ? 'Favourite — prioritised in your reels' : 'Star this moment — the studio will feature it'}
          className={`absolute top-2 left-2 w-8 h-8 rounded-full flex items-center justify-center shadow transition active:scale-90 ${
            item.favorite ? 'bg-amber-500 text-white' : 'bg-black/45 text-white/90 backdrop-blur hover:bg-black/65'
          }`}
          style={item.kind === 'video' ? { top: 44 } : undefined}
        >
          <Star className={`w-4 h-4 ${item.favorite ? 'fill-current' : ''}`} />
        </button>
      )}
      <div className="absolute top-2 right-2 flex gap-1.5">
        {a?.blurry && <span className="chip bg-black/55 text-amber-200 backdrop-blur" title="Sharper alternatives likely exist">Blurry</span>}
        {item.isDuplicateOf && (
          <span className="chip bg-black/55 text-white backdrop-blur" title="Near-duplicate of a stronger shot — excluded from auto selections">
            <Copy className="w-3 h-3" /> Duplicate
          </span>
        )}
      </div>
      <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/25 to-transparent p-3 pt-8 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="text-white text-xs font-semibold truncate">{item.name}</p>
          {a && (
            <p className="text-white/75 text-[11px] flex items-center gap-1 mt-0.5">
              <SceneIcon className="w-3 h-3" /> {SCENE_LABEL[a.scene] ?? 'Scene'}
              {a.faces > 0 && <span>· {a.faces} face{a.faces > 1 ? 's' : ''}</span>}
              {a.memoryScore != null && (
                <span className="inline-flex items-center gap-0.5 text-rose-200" title={a.memoryReasons?.join(' · ') || 'Memory importance'}>
                  <Heart className="w-3 h-3 fill-current" />{a.memoryScore}
                </span>
              )}
              {a.tooDark && <span className="text-amber-200">· dark</span>}
            </p>
          )}
        </div>
        <ScoreBadge score={a?.score} />
      </figcaption>
      {a?.tooDark && (
        <span className="absolute bottom-14 right-2 text-amber-200" title="Low light"><Droplets className="w-0 h-0 hidden" /></span>
      )}
    </figure>
  );
}
