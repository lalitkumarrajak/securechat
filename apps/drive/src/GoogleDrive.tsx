// The admin's own Google Drive, read-only, as a section of Drive: folders to go into, a search, and files
// to open (photos, PDFs, videos, Google Docs as PDF) or download. The server checks it's the admin on
// every request and sends each file through a link that works for an hour (server/gdriveBrowse.js).
// These files aren't end-to-end encrypted like the rest of Drive: they're the ones in the Google Drive.
import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Download, ExternalLink, FileText, Folder, Lock } from 'lucide-react';
import { t } from '@sanga/i18n';
import { Button, IconButton, Spinner } from '@sanga/ui/button';
import { fmtListTime } from '@sanga/ui/format';
import { sdk } from '@sanga/sdk';
import { fmtSize, kindOf, KIND_COLOR, type Kind } from './kinds';

export interface GFolder { id: string; name: string }
interface GFile { id: string; name: string; mime: string; size: number; modified: number; folder: boolean }
type Answer = { ready: false; reason: 'none' | 'scope' } | { ready: true; files: GFile[]; next: string };

const G = 'application/vnd.google-apps.';
function gKind(f: GFile): Kind {
  if (f.mime === G + 'document') return 'doc';
  if (f.mime === G + 'spreadsheet') return 'sheet';
  if (f.mime === G + 'presentation') return 'slides';
  if (f.mime === G + 'drawing') return 'image';
  return kindOf(f.mime, f.name);
}
// Google's own kinds that can't be opened outside Google (forms, sites, shortcuts…).
const closed = (f: GFile) => f.mime.startsWith(G) && !['document', 'spreadsheet', 'presentation', 'drawing'].some((k) => f.mime === G + k);

export function GoogleDriveView({ q, layout, path, onPath }: {
  q: string; layout: 'grid' | 'list'; path: GFolder[]; onPath: (p: GFolder[]) => void;
}) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const folder = path.at(-1)?.id ?? 'root';
  const search = q.trim();
  const ask = useRef(0);

  const load = async (page = '') => {
    const n = ++ask.current;
    if (!page) { setAnswer(null); setError(''); }
    const params = new URLSearchParams(search ? { q: search } : { folder });
    if (page) params.set('page', page);
    try {
      const a = await sdk().api<Answer>(`/api/admin/gdrive?${params}`);
      if (n !== ask.current) return;
      setAnswer((prev) => (page && prev?.ready && a.ready ? { ...a, files: [...prev.files, ...a.files] } : a));
    } catch (e) { if (n === ask.current) setError(e instanceof Error ? e.message : t('Something went wrong')); }
    finally { if (n === ask.current) setMore(false); }
  };
  // A search waits for you to stop typing.
  useEffect(() => { const id = setTimeout(() => void load(), search ? 350 : 0); return () => clearTimeout(id); }, [folder, search]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchFile = async (f: GFile, mode: 'open' | 'download') => {
    // A tab opened now, while it's still your tap: one opened after the wait would be blocked.
    const tab = mode === 'open' ? window.open('', '_blank') : null;
    setBusy(f.id);
    try {
      const r = await sdk().api<{ url: string; shown: boolean }>('/api/admin/gdrive/link', { id: f.id, mode });
      if (tab && r.shown) { tab.opener = null; tab.location.href = r.url; return; }
      tab?.close();
      const a = document.createElement('a');
      a.href = r.url; a.download = ''; a.rel = 'noopener';
      document.body.append(a); a.click(); a.remove();
    } catch (e) { tab?.close(); setError(e instanceof Error ? e.message : t('Something went wrong')); }
    finally { setBusy(''); }
  };
  const openItem = (f: GFile) => {
    if (f.folder) onPath(search ? [{ id: f.id, name: f.name }] : [...path, { id: f.id, name: f.name }]);
    else if (!closed(f)) void fetchFile(f, 'open');
  };

  const crumbs = (
    <div className="flex min-h-11 shrink-0 items-center gap-0.5 overflow-x-auto px-3 text-lg font-semibold [scrollbar-width:none]">
      {search ? <span className="truncate px-1">{t('Results for “{q}”', { q: search })}</span> : (
        <>
          {path.length ? <button type="button" onClick={() => onPath([])} className="shrink-0 rounded-lg px-1.5 py-0.5 text-muted hover:bg-hover hover:text-ink">{t('Google Drive')}</button>
            : <span className="truncate px-1">{t('Google Drive')}</span>}
          {path.map((c, i) => (
            <span key={c.id} className="flex min-w-0 items-center gap-0.5">
              <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
              {i < path.length - 1
                ? <button type="button" onClick={() => onPath(path.slice(0, i + 1))} className="shrink-0 truncate rounded-lg px-1.5 py-0.5 text-muted hover:bg-hover hover:text-ink">{c.name}</button>
                : <span className="truncate px-1">{c.name}</span>}
            </span>
          ))}
        </>
      )}
    </div>
  );

  const body = () => {
    if (error && !answer) return <p className="py-10 text-center text-sm text-danger" role="alert">{error}</p>;
    if (!answer) return <div className="grid place-items-center py-16"><Spinner className="size-6 text-accent" /></div>;
    if (!answer.ready) {
      return (
        <div className="mx-auto max-w-md py-12 text-center">
          <Lock className="mx-auto size-8 text-muted" />
          <p className="mt-3 font-medium">{answer.reason === 'scope' ? t('Sanga can’t see the rest of your Google Drive yet') : t('Google Drive isn’t set up on the server')}</p>
          {answer.reason === 'scope' && (
            <p className="mt-2 text-sm text-muted">{t('Run npm run google-drive-login again and allow “See all your Google Drive files”, then put the new GDRIVE_REFRESH_TOKEN on the server.')}</p>
          )}
        </div>
      );
    }
    if (!answer.files.length) return <p className="py-12 text-center text-sm text-muted">{search ? t('Nothing matches “{q}”.', { q: search }) : t('This folder is empty')}</p>;
    const folders = answer.files.filter((f) => f.folder), files = answer.files.filter((f) => !f.folder);
    const actions = (f: GFile) => !f.folder && !closed(f) && (
      <span className="flex shrink-0">
        <IconButton label={t('Open')} size="icon-sm" onClick={(e) => { e.stopPropagation(); void fetchFile(f, 'open'); }}><ExternalLink /></IconButton>
        <IconButton label={t('Download')} size="icon-sm" onClick={(e) => { e.stopPropagation(); void fetchFile(f, 'download'); }}><Download /></IconButton>
      </span>
    );
    const icon = (f: GFile, size: string) => {
      if (f.folder) return <Folder className={`${size} shrink-0 text-muted`} />;
      return <FileText className={`${size} shrink-0`} style={{ color: KIND_COLOR[gKind(f)] }} />;
    };
    const sub = (f: GFile) => [f.modified ? fmtListTime(f.modified) : '', f.size ? fmtSize(f.size) : ''].filter(Boolean).join(' · ');
    return (
      <>
        {error && <p className="mb-3 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger" role="alert">{error}</p>}
        {layout === 'list' ? (
          <ul className="divide-y divide-line/70 overflow-hidden rounded-3xl border border-line/70 bg-panel shadow-sm">
            {answer.files.map((f) => (
              <li key={f.id}>
                <div role="button" tabIndex={0} onClick={() => openItem(f)} onKeyDown={(e) => { if (e.key === 'Enter') openItem(f); }}
                  className="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-hover">
                  {busy === f.id ? <Spinner className="size-6 text-accent" /> : icon(f, 'size-6')}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{f.name}</span>
                    {sub(f) && <span className="block truncate text-xs text-muted">{sub(f)}</span>}
                  </span>
                  {actions(f)}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <>
            {folders.length > 0 && (
              <section aria-label={t('Folders')} className="mb-5">
                <h2 className="mb-2 px-1 text-sm font-medium text-muted">{t('Folders')}</h2>
                <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  {folders.map((f) => (
                    <li key={f.id}>
                      <button type="button" onClick={() => openItem(f)} className="flex w-full items-center gap-3 rounded-2xl border border-line/70 bg-panel px-3.5 py-3 text-left shadow-sm hover:bg-hover">
                        {icon(f, 'size-5')}<span className="truncate text-sm font-medium">{f.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {files.length > 0 && (
              <section aria-label={t('Files')}>
                <h2 className="mb-2 px-1 text-sm font-medium text-muted">{t('Files')}</h2>
                <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  {files.map((f) => (
                    <li key={f.id}>
                      <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-line/70 bg-panel shadow-sm">
                        <button type="button" onClick={() => openItem(f)} disabled={closed(f)} className="grid h-24 place-items-center bg-panel-2 hover:bg-hover disabled:cursor-default">
                          {busy === f.id ? <Spinner className="size-8 text-accent" /> : icon(f, 'size-10')}
                        </button>
                        <div className="flex items-start gap-1 p-2.5">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium" title={f.name}>{f.name}</span>
                            {sub(f) && <span className="block truncate text-xs text-muted">{sub(f)}</span>}
                          </span>
                        </div>
                        <div className="mt-auto flex justify-end px-1 pb-1">{actions(f)}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
        {answer.next && (
          <div className="mt-4 flex justify-center">
            <Button variant="outline" disabled={more} onClick={() => { setMore(true); void load(answer.next); }}>{more ? <Spinner className="size-4" /> : null}{t('Show more')}</Button>
          </div>
        )}
      </>
    );
  };

  return (
    <>
      {crumbs}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-3 pt-1 pb-28 md:px-5 md:pb-10">
          <p className="mb-3 rounded-xl bg-panel-2 px-3 py-2 text-xs text-muted">{t('Your own Google Drive, only for you. Read-only: nothing here can be changed from Sanga.')}</p>
          {body()}
        </div>
      </div>
    </>
  );
}
