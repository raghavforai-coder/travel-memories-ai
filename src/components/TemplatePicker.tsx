import { Check, Play, Sparkles } from 'lucide-react';
import { REEL_TEMPLATES } from '../services/templates';
import { STYLE_PRESETS, cssFilter } from '../services/grade';

export default function TemplatePicker({
  value, onChange, previewUrl,
}: {
  value: string;
  onChange: (id: string) => void;
  previewUrl?: string | null;
}) {
  const autoActive = value === 'auto';
  return (
    <div>
      <button
        type="button"
        onClick={() => onChange('auto')}
        className={`w-full text-left rounded-3xl border-2 p-4 flex items-center gap-3 transition-all ${
          autoActive ? 'border-amber-600 bg-amber-50 shadow-glow' : 'border-ivory-300 bg-white hover:border-amber-400'
        }`}
      >
        <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white flex items-center justify-center shrink-0">
          <Sparkles className="w-5 h-5" />
        </span>
        <span className="flex-1 min-w-0">
          <span className="font-serif text-lg block">Auto — best fit for your trip</span>
          <span className="text-xs text-stone-500 block">The studio analyses your scenes, light and colours, then picks the template (and composes its matching soundtrack) for you.</span>
        </span>
        {autoActive && <Check className="w-5 h-5 text-amber-700 shrink-0" />}
      </button>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
        {REEL_TEMPLATES.map((tpl) => {
          const active = value === tpl.id;
          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onChange(tpl.id)}
              className={`relative text-left rounded-3xl overflow-hidden border-2 transition-all group ${
                active ? 'border-amber-600 shadow-glow' : 'border-transparent hover:border-amber-300'
              }`}
              aria-label={`Template ${tpl.name}: ${tpl.tagline}`}
            >
              <div
                className="h-36 sm:h-44 relative overflow-hidden"
                style={{ background: `linear-gradient(150deg, ${tpl.colors[0]}, ${tpl.colors[1]} 55%, ${tpl.colors[2]})` }}
              >
                {previewUrl && (
                  <img
                    src={previewUrl} alt=""
                    className={`absolute inset-0 w-full h-full object-cover opacity-90 tplmv-${tpl.motion}`}
                    style={{ filter: cssFilter({ ...STYLE_PRESETS[tpl.grade], ...(tpl.gradeOverrides ?? {}) }) }}
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/10" />
                {active && (
                  <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-amber-600 text-white flex items-center justify-center shadow">
                    <Check className="w-3.5 h-3.5" />
                  </span>
                )}
                <span className="chip absolute top-2 left-2 bg-black/45 text-white backdrop-blur !text-[10px]"><Play className="w-3 h-3" /> {tpl.motionLabel}</span>
                <span className="absolute bottom-0 inset-x-0 p-3">
                  <span className="font-serif text-white text-lg leading-tight block drop-shadow">{tpl.name}</span>
                  <span className="text-[11px] text-white/80 block leading-snug">{tpl.bestFor}</span>
                </span>
              </div>
            </button>
          );
        })}
      </div>
      {value !== 'auto' && (
        <p className="text-xs text-stone-400 mt-2">
          Selected: <strong className="text-charcoal-800">{REEL_TEMPLATES.find((t) => t.id === value)?.name}</strong> — {REEL_TEMPLATES.find((t) => t.id === value)?.tagline}. Motion, transitions, titles and the composed soundtrack follow this template.
        </p>
      )}
    </div>
  );
}
