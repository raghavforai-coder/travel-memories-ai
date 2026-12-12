import { useEffect, useState, type ReactNode } from 'react';
import { Check, Copy, Download, Share2, Trash2, X } from 'lucide-react';

/** Renders a Blob as an <img> with a managed object URL. */
export function BlobImg({ blob, alt, className }: { blob?: Blob; alt: string; className?: string }) {
  const [url, setUrl] = useState<string>('');
  useEffect(() => {
    if (!blob || !blob.size) { setUrl(''); return; }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  if (!url) return <div className={`bg-ivory-200 flex items-center justify-center text-stone-400 text-xs ${className ?? ''}`}>No preview</div>;
  return <img src={url} alt={alt} loading="lazy" className={className} />;
}

/** Renders a Blob as a muted looping <video> preview. */
export function BlobVideo({ blob, className, controls = true }: { blob?: Blob; className?: string; controls?: boolean }) {
  const [url, setUrl] = useState<string>('');
  useEffect(() => {
    if (!blob || !blob.size) { setUrl(''); return; }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  if (!url) return <div className={`bg-charcoal-900 ${className ?? ''}`} />;
  return <video src={url} controls={controls} playsInline preload="metadata" className={className} />;
}

export function ToastHost({ toasts, dismiss }: { toasts: { id: number; kind: 'ok' | 'err' | 'info'; text: string }[]; dismiss: (id: number) => void }) {
  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[90] flex flex-col gap-2 w-[min(92vw,480px)] pointer-events-none">
      {toasts.map((t) => (
        <button
          key={t.id} onClick={() => dismiss(t.id)}
          className={`pointer-events-auto flex items-start gap-2.5 rounded-2xl px-4 py-3 text-left text-sm font-medium shadow-lift animate-fadeUp ${
            t.kind === 'err' ? 'bg-red-700 text-white' : t.kind === 'ok' ? 'bg-charcoal-900 text-ivory-50' : 'bg-white text-charcoal-900 border border-ivory-300'
          }`}
        >
          {t.kind === 'ok' ? <Check className="w-4 h-4 mt-0.5 shrink-0 text-emerald-300" /> : null}
          <span className="flex-1">{t.text}</span>
          <X className="w-4 h-4 mt-0.5 shrink-0 opacity-60" />
        </button>
      ))}
    </div>
  );
}

export function ProgressModal({
  open, title, detail, fraction, onCancel, cancelLabel = 'Cancel',
}: {
  open: boolean; title: string; detail?: string; fraction: number; onCancel?: () => void; cancelLabel?: string;
}) {
  if (!open) return null;
  const pct = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  return (
    <div className="fixed inset-0 z-[80] bg-charcoal-900/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
      <div className="card w-full max-w-md p-6 animate-fadeUp">
        <div className="flex items-center gap-3 mb-1">
          <span className="relative flex h-3 w-3">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-500 opacity-60" />
            <span className="relative inline-flex rounded-full h-3 w-3 bg-amber-600" />
          </span>
          <h3 className="font-serif text-xl">{title}</h3>
        </div>
        {detail ? <p className="text-sm text-stone-500 mb-4 truncate">{detail}</p> : <div className="mb-4" />}
        <div className="h-2.5 rounded-full bg-ivory-200 overflow-hidden mb-2">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{ width: `${pct}%`, background: 'linear-gradient(90deg,#d97706,#b45309)' }}
          />
        </div>
        <div className="flex justify-between text-xs font-semibold text-stone-500 mb-4">
          <span>{pct}%</span><span>Keep this tab open — everything happens on your device</span>
        </div>
        {onCancel ? (
          <button className="btn-ghost w-full" onClick={onCancel}>{cancelLabel}</button>
        ) : null}
      </div>
    </div>
  );
}

export function ScoreBadge({ score }: { score?: number }) {
  if (score == null) return null;
  const tone = score >= 75 ? 'bg-emerald-600 text-white' : score >= 55 ? 'bg-amber-500 text-white' : 'bg-stone-500 text-white';
  return <span className={`chip ${tone} shadow`} title="Photo quality score (sharpness, exposure, colour, composition)">{score}</span>;
}

export function IconBtn({
  onClick, title, children, danger,
}: { onClick: () => void; title: string; children: ReactNode; danger?: boolean }) {
  return (
    <button
      onClick={onClick} title={title} aria-label={title}
      className={`inline-flex items-center justify-center w-10 h-10 rounded-full transition active:scale-95 ${
        danger ? 'bg-white/90 text-red-600 hover:bg-red-50 shadow' : 'bg-white/90 text-charcoal-800 hover:bg-white shadow'
      }`}
    >{children}</button>
  );
}

export function CopyBtn({ text, label = 'Copy caption' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn-ghost !px-3.5 !py-2 text-xs"
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); } catch { /* clipboard may need permission */ }
        setDone(true);
        setTimeout(() => setDone(false), 1600);
      }}
    >
      {done ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
      {done ? 'Copied' : label}
    </button>
  );
}

export { Download, Share2, Trash2 };

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="card p-10 text-center flex flex-col items-center gap-3 animate-fadeUp">
      <div className="w-14 h-14 rounded-full bg-ivory-200 flex items-center justify-center text-amber-700">{icon}</div>
      <h3 className="font-serif text-2xl">{title}</h3>
      <p className="text-sm text-stone-500 max-w-sm">{body}</p>
      {action}
    </div>
  );
}
