// How a file looks inside a message bubble.
import { Download, FileText } from 'lucide-react';
import { downloadDataUrl, fileExt, fmtSize } from '../../lib/files';
import type { Msg } from '../../lib/types';
import { setChatUi } from './chatUi';
import { stop } from './attachments';
import { t, tn } from '@sanga/i18n';

export function FileCard({ m }: { m: Msg }) {
  const f = m.file!;
  const video = f.mime.startsWith('video/');
  const save = (e: React.MouseEvent) => { e.stopPropagation(); downloadDataUrl(m.src!, f.name); };
  // PDFs and photos open full screen, where they can be zoomed; anything else only downloads.
  const openable = !!m.src && (f.mime === 'application/pdf' || /\.pdf$/i.test(f.name) || f.mime.startsWith('image/'));
  const open = () => {
    if (openable) setChatUi({ doc: { name: f.name, mime: f.mime.startsWith('image/') ? f.mime : 'application/pdf', size: f.size, src: m.src! } });
    else if (f.thumb) setChatUi({ viewer: f.thumb });
  };
  return (
    <div className="w-72 max-w-full" onClick={stop}>
      {video ? (
        <video src={m.src} poster={f.thumb} controls playsInline preload="none" className="mb-1 block max-h-72 w-full rounded-xl bg-black" />
      ) : f.thumb ? (
        <button onClick={open} className="mb-1 block w-full overflow-hidden rounded-xl border border-line bg-white" aria-label={t('Preview')}>
          <img src={f.thumb} alt="" className="mx-auto block max-h-56 max-w-full object-contain" />
        </button>
      ) : f.text ? (
        <pre className="mb-1 max-h-32 overflow-hidden rounded-xl bg-ink/5 p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted">{f.text}</pre>
      ) : null}
      <div className={`flex items-center gap-3 rounded-xl bg-ink/5 p-2 ${openable ? 'cursor-pointer' : ''}`} onClick={openable ? open : undefined}>
        <span className="relative grid size-10 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent-ink">
          <FileText className="size-5" />
          <span className="absolute -bottom-1 rounded bg-accent px-1 text-[9px] leading-3 font-bold text-white">{fileExt(f.name, f.mime)}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{f.name}</span>
          <span className="block text-xs text-muted">{[f.pages && tn(f.pages, '{n} page', '{n} pages'), fmtSize(f.size), fileExt(f.name, f.mime)].filter(Boolean).join(' · ')}</span>
        </span>
        <button onClick={save} aria-label={t('Download {name}', { name: f.name })} className="grid size-9 shrink-0 place-items-center rounded-full border border-line text-muted hover:text-ink">
          <Download className="size-4" />
        </button>
      </div>
    </div>
  );
}
