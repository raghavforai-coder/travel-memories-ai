import { useRef, useState } from 'react';
import { CloudUpload, FolderOpen, ImagePlus, Music4, X } from 'lucide-react';
import { formatBytes } from '../services/exporter';
import { classifyFile } from '../services/mediaImport';

export function summarise(files: File[]) {
  let photos = 0, videos = 0, size = 0;
  for (const f of files) {
    const k = classifyFile(f);
    if (k === 'photo') photos++;
    else if (k === 'video') videos++;
    size += f.size;
  }
  return { photos, videos, size };
}

export default function UploadZone({
  files, setFiles, compact,
}: {
  files: File[];
  setFiles: (f: File[]) => void;
  compact?: boolean;
}) {
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const summary = summarise(files);

  const add = (list: FileList | File[]) => {
    const incoming = Array.from(list as ArrayLike<File>);
    // De-dupe by name+size+modified time, updating the set as each file is
    // accepted so duplicates *within* the same batch are also caught.
    const key = (f: File) => `${f.name}:${f.size}:${f.lastModified}`;
    const seen = new Set(files.map(key));
    const accepted: File[] = [];
    for (const f of incoming) {
      const k = key(f);
      if (!seen.has(k)) { seen.add(k); accepted.push(f); }
    }
    setFiles([...files, ...accepted]);
  };

  return (
    <div>
      <div
        role="button" tabIndex={0}
        aria-label="Upload trip photos and videos"
        onClick={() => fileRef.current?.click()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click(); }}
        onDragEnter={(e) => { e.preventDefault(); setDragging(true); }}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={(e) => { e.preventDefault(); setDragging(false); }}
        onDrop={(e) => {
          e.preventDefault(); setDragging(false);
          if (e.dataTransfer.files.length) add(e.dataTransfer.files);
        }}
        className={`cursor-pointer rounded-[2rem] border-2 border-dashed transition-all duration-300 text-center ${
          dragging ? 'border-amber-600 bg-amber-50 scale-[1.01]' : 'border-ivory-300 bg-white/70 hover:border-amber-500 hover:bg-white'
        } ${compact ? 'p-6' : 'p-10 sm:p-14'}`}
      >
        <div className="mx-auto w-16 h-16 rounded-full flex items-center justify-center bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-glow mb-4">
          <CloudUpload className="w-7 h-7" />
        </div>
        <p className="font-serif text-2xl mb-1">{dragging ? 'Let go to add your memories' : 'Drop your trip here'}</p>
        <p className="text-sm text-stone-500 max-w-md mx-auto">
          Photos &amp; videos, folders welcome. JPG · PNG · WEBP · HEIC (where supported) · MP4 · MOV · WEBM.
          Everything stays on this device — nothing is uploaded anywhere.
        </p>
        <div className="flex flex-wrap justify-center gap-2 mt-5">
          <span className="btn-primary !py-2.5 pointer-events-none"><ImagePlus className="w-4 h-4" /> Choose photos &amp; videos</span>
          <button
            type="button"
            className="btn-ghost pointer-events-auto"
            onClick={(e) => { e.stopPropagation(); folderRef.current?.click(); }}
          >
            <FolderOpen className="w-4 h-4" /> Choose a folder (desktop)
          </button>
        </div>
        <input
          ref={fileRef} type="file" multiple accept="image/*,video/*,.heic,.heif,.mov,.m4v"
          className="hidden"
          onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ''; }}
        />
        <input
          ref={folderRef} type="file" multiple accept="image/*,video/*,.heic,.heif,.mov,.m4v"
          className="hidden"
          {...({ webkitdirectory: '' } as Record<string, string>)}
          onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ''; }}
        />
      </div>

      {files.length > 0 && (
        <div className="card mt-4 p-4 animate-fadeUp">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm font-medium mb-3">
            <span>{summary.photos} photo{summary.photos === 1 ? '' : 's'}</span>
            <span>{summary.videos} video{summary.videos === 1 ? '' : 's'}</span>
            <span className="text-stone-500">{formatBytes(summary.size)} total</span>
            <button className="ml-auto text-xs font-bold text-red-600 hover:underline" onClick={() => setFiles([])}>Clear all</button>
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
            {files.slice(0, 60).map((f, i) => (
              <span key={`${f.name}-${i}`} className="chip bg-ivory-200 text-charcoal-800 max-w-[220px]">
                <span className="truncate">{f.name}</span>
                <button
                  aria-label={`Remove ${f.name}`}
                  onClick={() => setFiles(files.filter((_, j) => j !== i))}
                  className="shrink-0 hover:text-red-600"
                ><X className="w-3 h-3" /></button>
              </span>
            ))}
            {files.length > 60 && <span className="chip bg-charcoal-900 text-white">+{files.length - 60} more</span>}
          </div>
          <p className="text-xs text-stone-400 mt-3 flex items-center gap-1.5">
            <Music4 className="w-3.5 h-3.5" />
            Tip: you can also add your own soundtrack in the next step — copyrighted music is never downloaded for you.
          </p>
        </div>
      )}
    </div>
  );
}
