// A file opened full screen: photos (zoom with a double tap, pinch or the mouse wheel, drag to look
// around), videos, music, PDFs page by page (zoom the same way), and text, code and CSV tables. Swipe, the arrow keys or
// the side buttons go to the next or previous file in the folder.
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, EllipsisVertical, Music, Star, TriangleAlert, WrapText, X, ZoomIn, ZoomOut } from 'lucide-react';
import { PdfView, ZoomImage, viewerDark as dark } from '@sanga/ui/viewer';
import { Button, IconButton, Spinner } from '@sanga/ui/button';
import { cn } from '@sanga/ui/utils';
import { t } from '@sanga/i18n';
import { ext, fmtSize, isHeic, kindName, previewable } from './kinds';
import { ItemMenu, KindIcon, kindOfEntry, type Action } from './parts';
import { download, fileBlob, useDrive, type Entry, type Source } from './store';
import { fromHeic } from './thumbs';
import { parseCsv } from './csv';

export function Viewer({ list, id, onNav, onClose, onAction, srcOf, readOnly, noClose }: {
  list: Entry[]; id: string; onNav: (id: string) => void; onClose: () => void; onAction?: (a: Action, e: Entry) => void;
  /** Where a file's pieces come from, for files someone shared (yours by default). */
  srcOf?: (e: Entry) => Source | undefined;
  /** Someone else's: only Download. */
  readOnly?: boolean;
  /** The whole page (a shared file opened from its link): nothing to close to. */
  noClose?: boolean;
}) {
  const live = useDrive((s) => (readOnly ? undefined : s.entries[id]));
  const i = list.findIndex((x) => x.id === id);
  const e = live && !live.deleted ? live : list[i];
  const prev = i > 0 ? list[i - 1] : null, next = i >= 0 && i < list.length - 1 ? list[i + 1] : null;
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (document.querySelector('[role=dialog]:not([data-viewer]),[role=menu]')) return; // a window or menu over the preview has the keys
      if (ev.key === 'Escape') onClose();
      else if (ev.key === 'ArrowLeft' && prev) onNav(prev.id);
      else if (ev.key === 'ArrowRight' && next) onNav(next.id);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [prev, next, onNav, onClose]);
  useEffect(() => { if (!e) onClose(); }, [e, onClose]);

  // A sideways swipe (not while zoomed in) goes to the next or previous file.
  const touch = useRef<{ x: number; y: number } | null>(null);
  if (!e) return null;
  const k = kindOfEntry(e);
  const src = srcOf?.(e);

  return (
    <div role="dialog" aria-modal aria-label={e.name} data-viewer className="fixed inset-0 z-40 flex flex-col bg-[#0b0d10] text-white animate-fade-in"
      onTouchStart={(ev) => { if (ev.touches.length === 1) touch.current = { x: ev.touches[0].clientX, y: ev.touches[0].clientY }; else touch.current = null; }}
      onTouchEnd={(ev) => {
        const s = touch.current; touch.current = null;
        if (!s || zoomed || (k !== 'image' && k !== 'audio' && k !== 'other')) return;
        const dx = ev.changedTouches[0].clientX - s.x, dy = ev.changedTouches[0].clientY - s.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { const to = dx < 0 ? next : prev; if (to) onNav(to.id); }
      }}>
      <header className="flex h-14 shrink-0 items-center gap-2 bg-gradient-to-b from-black/60 to-transparent px-2 pt-[env(safe-area-inset-top)]">
        {noClose ? <span className="w-2" /> : <IconButton label={t('Close')} className={dark} onClick={onClose}><X /></IconButton>}
        <KindIcon e={e} className="size-5 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate font-medium">{e.name}{e.starred && <Star className="size-3.5 shrink-0 fill-amber-400 text-amber-400" aria-label={t('Starred')} />}</p>
          <p className="truncate text-xs text-white/55">{kindName(k)} · {fmtSize(e.size ?? 0)}{list.length > 1 && i >= 0 ? ` · ${t('{i} of {n}', { i: i + 1, n: list.length })}` : ''}</p>
        </div>
        <IconButton label={t('Download')} className={dark} onClick={() => void download(e, src).catch(() => {})}><Download /></IconButton>
        {!readOnly && onAction && <ItemMenu e={e} onAction={onAction} trigger={<IconButton label={t('More')} className={dark}><EllipsisVertical /></IconButton>} />}
      </header>

      <div className="relative min-h-0 flex-1">
        <Content key={e.id} e={e} src={src} onZoom={setZoomed} />
        {prev && <Side side="left" label={t('Previous')} onClick={() => onNav(prev.id)} />}
        {next && <Side side="right" label={t('Next')} onClick={() => onNav(next.id)} />}
      </div>
    </div>
  );
}

function Side({ side, label, onClick }: { side: 'left' | 'right'; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={cn('absolute top-1/2 z-10 hidden size-12 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white backdrop-blur hover:bg-black/70 md:grid', side === 'left' ? 'left-4' : 'right-4')}>
      {side === 'left' ? <ChevronLeft className="size-6" /> : <ChevronRight className="size-6" />}
    </button>
  );
}

/** The file's contents, fetched and opened, as an object URL (and the Blob, for PDFs and text). */
function useFile(e: Entry, enabled: boolean, src?: Source) {
  const [state, setState] = useState<{ url?: string; blob?: Blob; error?: boolean }>({});
  useEffect(() => {
    if (!enabled) return;
    let url = '', gone = false;
    (async () => {
      let blob = await fileBlob(e, src);
      if (isHeic(e.mime ?? '', e.name)) blob = await fromHeic(blob);
      url = URL.createObjectURL(blob);
      if (gone) URL.revokeObjectURL(url); else setState({ url, blob });
    })().catch(() => { if (!gone) setState({ error: true }); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [e.id, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

function Content({ e, src, onZoom }: { e: Entry; src?: Source; onZoom: (z: boolean) => void }) {
  const k = kindOfEntry(e);
  const can = previewable(e.mime ?? '', e.name, e.size ?? 0);
  const { url, blob, error } = useFile(e, can, src);
  const progress = useDrive((s) => s.fetching[e.id]);

  if (!can) return <NoPreview e={e} src={src} />;
  if (error) return <NoPreview e={e} src={src} failed />;
  if (!url || !blob) {
    return (
      <div className="absolute inset-0 grid place-items-center">
        {e.thumb && <img src={e.thumb} alt="" className="absolute inset-0 size-full scale-110 object-contain opacity-40 blur-2xl" aria-hidden />}
        <div className="relative flex flex-col items-center gap-3" role="status">
          {e.thumb && (k === 'image' || k === 'video') && <img src={e.thumb} alt="" className="max-h-[50dvh] max-w-[80vw] rounded-lg object-contain opacity-80" />}
          <span className="flex items-center gap-2 rounded-full bg-black/50 px-4 py-2 text-sm backdrop-blur">
            <Spinner className="size-4" />{progress != null && progress > 0 ? t('Opening… {p}%', { p: Math.round(progress * 100) }) : t('Opening…')}
          </span>
        </div>
      </div>
    );
  }
  if (k === 'image') return <ZoomImage url={url} alt={e.name} onZoom={onZoom} />;
  if (k === 'video') return <div className="absolute inset-0 grid place-items-center p-2"><video src={url} controls autoPlay playsInline className="max-h-full max-w-full rounded-lg bg-black" /></div>;
  if (k === 'audio') {
    return (
      <div className="absolute inset-0 grid place-items-center p-6">
        <div className="w-full max-w-md rounded-3xl bg-white/[0.06] p-8 text-center ring-1 ring-white/10">
          <span className="mx-auto grid size-28 place-items-center rounded-3xl bg-gradient-to-br from-violet-500 to-fuchsia-700 shadow-2xl"><Music className="size-14" /></span>
          <p className="mt-5 truncate text-lg font-semibold">{e.name.replace(/\.[^.]+$/, '')}</p>
          <audio src={url} controls autoPlay className="mt-5 w-full" />
        </div>
      </div>
    );
  }
  if (k === 'pdf') return <PdfView blob={blob} />;
  return <TextView blob={blob} name={e.name} />;
}

function NoPreview({ e, src, failed }: { e: Entry; src?: Source; failed?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="absolute inset-0 grid place-items-center p-6 text-center">
      <div>
        <span className="mx-auto grid size-24 place-items-center rounded-3xl bg-white/[0.07] ring-1 ring-white/10">
          {failed ? <TriangleAlert className="size-11 text-amber-400" /> : <KindIcon e={e} className="size-12" />}
        </span>
        <p className="mt-4 max-w-sm truncate text-lg font-semibold">{e.name}</p>
        <p className="mt-1 text-sm text-white/60">{failed ? t('Couldn’t open this file. Check your connection and try again.') : t('No preview for this kind of file.')}</p>
        <Button className="mt-5" loading={busy} onClick={() => { setBusy(true); void download(e, src).catch(() => {}).finally(() => setBusy(false)); }}>
          <Download className="size-4" />{t('Download')} · {fmtSize(e.size ?? 0)}
        </Button>
      </div>
    </div>
  );
}

// ---------- text, code, CSV ----------
const MAX_TEXT = 2_000_000;

function TextView({ blob, name }: { blob: Blob; name: string }) {
  const [text, setText] = useState<string | null>(null);
  const [wrap, setWrap] = useState(true);
  const [size, setSize] = useState(13); // text size, − / + to zoom
  useEffect(() => { void blob.slice(0, MAX_TEXT).text().then(setText, () => setText('')); }, [blob]);
  if (text == null) return <div className="absolute inset-0 grid place-items-center"><Spinner className="size-6" /></div>;
  const e = ext(name);
  const table = e === 'csv' || e === 'tsv' ? parseCsv(text, e === 'tsv' ? '\t' : ',') : null;

  return (
    <div className="absolute inset-0 overflow-auto px-3 pt-2 pb-6 md:px-6">
      <div className="mx-auto max-w-5xl overflow-hidden rounded-2xl bg-panel text-ink shadow-2xl">
        {table ? (
          <div className="overflow-auto">
            <table className="w-full border-collapse text-sm">
              <tbody>
                {table.map((r, i) => (
                  <tr key={i} className={i === 0 ? 'sticky top-0 bg-panel-2 font-semibold' : 'odd:bg-panel even:bg-panel-2/50'}>
                    <td className="border-r border-line px-2 py-1.5 text-right text-xs text-muted tabular-nums select-none">{i + 1}</td>
                    {r.map((c, j) => <td key={j} className="max-w-xs truncate border-r border-line/60 px-3 py-1.5 whitespace-nowrap" title={c}>{c}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-end gap-1 border-b border-line px-2 py-1">
              <IconButton label={t('Zoom out')} size="icon-sm" disabled={size <= 9} onClick={() => setSize(size - 2)}><ZoomOut /></IconButton>
              <IconButton label={t('Zoom in')} size="icon-sm" disabled={size >= 33} onClick={() => setSize(size + 2)}><ZoomIn /></IconButton>
              <IconButton label={wrap ? t('Don’t wrap lines') : t('Wrap lines')} size="icon-sm" className={cn(wrap && 'text-accent')} onClick={() => setWrap(!wrap)}><WrapText /></IconButton>
            </div>
            <pre style={{ fontSize: size }} className={cn('overflow-x-auto p-4 font-mono leading-relaxed md:p-6', wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre')}>{text || ' '}</pre>
          </>
        )}
        {blob.size > MAX_TEXT && <p className="border-t border-line px-4 py-2 text-sm text-muted">{t('Showing the start of the file. Download it to see all of it.')}</p>}
      </div>
    </div>
  );
}
