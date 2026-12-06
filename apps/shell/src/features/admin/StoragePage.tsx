// Storage, on the More page for the admin only: how much space Drive's store (the Google Drive) has and
// uses, how much each person uses, and how much each may use. The server checks it's the admin on every
// request; this page only hides itself from everyone else.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, RotateCcw, Search } from 'lucide-react';
import { t } from '@sanga/i18n';
import { Button, Spinner } from '@sanga/ui/button';
import { Dialog } from '@sanga/ui/dialog';
import { Input, Label } from '@sanga/ui/input';
import { api } from '../../lib/engine';
import { back } from '../../lib/nav';
import { useApp } from '../../state/app';
import { Avatar } from '../../components/Avatar';
import { AppTabs } from '../nav/AppTabs';

interface Person { u: string; name: string; used: number; files: number; max: number; custom: boolean }
interface Storage {
  kind: 'gdrive' | 'r2' | 'db';
  drive: { limit: number | null; usage: number; inDrive: number; trash: number } | { error: true } | null;
  used: number; totalMax: number; defaultMax: number; users: Person[]; people: number;
}

const GB = 1024 ** 3;
function fmtBytes(n: number) {
  if (n >= 1024 ** 4) return `${(n / 1024 ** 4).toFixed(2)} TB`;
  if (n >= GB) return `${(n / GB).toFixed(n >= 10 * GB ? 1 : 2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function Bar({ used, max }: { used: number; max: number | null }) {
  const pct = max ? Math.min(100, (used / max) * 100) : 0;
  return (
    <div className="h-2 overflow-hidden rounded-full bg-panel-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      <div className={`h-full rounded-full ${pct >= 90 ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function StoragePage() {
  const meLoaded = useApp((s) => !!s.me);
  const isAdmin = useApp((s) => !!s.me?.admin);
  const [data, setData] = useState<Storage | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Person | null>(null);

  const load = useCallback(async () => {
    setError('');
    try { setData(await api<Storage>('/api/admin/storage')); }
    catch (e) { setError(e instanceof Error ? e.message : t('Something went wrong')); }
  }, []);
  useEffect(() => { if (isAdmin) void load(); else if (meLoaded) back(); }, [isAdmin, meLoaded, load]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.users ?? []).filter((p) => !s || p.u.includes(s) || p.name.toLowerCase().includes(s));
  }, [data, q]);

  if (!isAdmin) return null;
  const drive = data?.drive && !('error' in data.drive) ? data.drive : null;
  return (
    <section aria-label={t('Storage')} className="mx-auto flex h-[var(--app-h,100dvh)] max-w-[1600px] flex-col bg-bg md:border-x md:border-line">
      <header className="flex items-center gap-2 border-b border-line px-2 py-2">
        <button onClick={back} aria-label={t('Back')} className="grid size-10 place-items-center rounded-full hover:bg-hover"><ArrowLeft className="size-5" /></button>
        <h1 className="flex-1 text-lg font-semibold">{t('Storage')}</h1>
        <button onClick={() => void load()} aria-label={t('Refresh')} className="grid size-10 place-items-center rounded-full hover:bg-hover"><RotateCcw className="size-4" /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-4 px-4 py-4 md:px-8">
          {error && <p className="rounded-xl bg-danger/10 p-3 text-sm text-danger" role="alert">{error}</p>}
          {!data && !error && <div className="grid place-items-center py-16"><Spinner className="size-6 text-accent" /></div>}
          {data && (
            <>
              {data.kind === 'gdrive' && (
                <div className="rounded-2xl border border-line p-4">
                  <p className="text-sm font-medium">{t('Google Drive')}</p>
                  {drive ? (
                    <>
                      <p className="mt-1 text-2xl font-bold tabular-nums">{fmtBytes(drive.usage)} <span className="text-base font-normal text-muted">/ {drive.limit ? fmtBytes(drive.limit) : t('unlimited')}</span></p>
                      <div className="mt-2"><Bar used={drive.usage} max={drive.limit} /></div>
                      <p className="mt-2 text-sm text-muted">
                        {drive.limit != null && t('{free} free', { free: fmtBytes(Math.max(0, drive.limit - drive.usage)) })}
                        {drive.limit != null && ' · '}{t('Sanga files: {n}', { n: fmtBytes(data.used) })}
                        {drive.trash > 0 && ` · ${t('In the bin: {n}', { n: fmtBytes(drive.trash) })}`}
                      </p>
                    </>
                  ) : <p className="mt-1 text-sm text-danger">{t('Couldn’t reach Google Drive')}</p>}
                </div>
              )}
              <div className="rounded-2xl border border-line p-4">
                <p className="text-sm font-medium">{t('Sanga Drive, everyone together')}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">{fmtBytes(data.used)} <span className="text-base font-normal text-muted">/ {fmtBytes(data.totalMax)}</span></p>
                <div className="mt-2"><Bar used={data.used} max={data.totalMax} /></div>
                <p className="mt-2 text-sm text-muted">{t('{n} people · {max} each unless you change it', { n: data.people, max: fmtBytes(data.defaultMax) })}</p>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
                <Input aria-label={t('Search people')} placeholder={t('Search people')} value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
              </div>
              <ul className="divide-y divide-line rounded-2xl border border-line">
                {shown.map((p) => (
                  <li key={p.u}>
                    <button onClick={() => setEditing(p)} className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-hover">
                      <Avatar u={p.u} name={p.name || p.u} size={36} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{p.name || p.u} <span className="font-normal text-muted">@{p.u}</span></p>
                        <div className="mt-1"><Bar used={p.used} max={p.max} /></div>
                        <p className="mt-1 text-xs text-muted tabular-nums">
                          {fmtBytes(p.used)} / {fmtBytes(p.max)}{p.custom && ` · ${t('changed')}`} · {t('{n} files', { n: p.files })}
                        </p>
                      </div>
                    </button>
                  </li>
                ))}
                {!shown.length && <li className="px-3 py-6 text-center text-sm text-muted">{t('No one found')}</li>}
              </ul>
            </>
          )}
        </div>
      </div>
      {data && <LimitDialog person={editing} data={data} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
      <AppTabs />
    </section>
  );
}

function LimitDialog({ person, data, onClose, onSaved }: { person: Person | null; data: Storage; onClose: () => void; onSaved: () => void }) {
  return (
    <Dialog open={!!person} onOpenChange={(o) => { if (!o) onClose(); }} title={person ? t('Space for {name}', { name: person.name || person.u }) : ''}>
      {person && <LimitForm key={person.u} person={person} data={data} onSaved={onSaved} onClose={onClose} />}
    </Dialog>
  );
}

function LimitForm({ person, data, onSaved, onClose }: { person: Person; data: Storage; onSaved: () => void; onClose: () => void }) {
  const [text, setText] = useState(String(+(person.max / GB).toFixed(2)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const gb = Number(text.replace(',', '.'));
  const valid = text.trim() !== '' && Number.isFinite(gb) && gb >= 0 && gb * GB <= data.totalMax;
  const save = async (max: number | null) => {
    setBusy(true); setError('');
    try { await api('/api/admin/storage', { u: person.u, max }); onSaved(); }
    catch (e) { setError(e instanceof Error ? e.message : t('Something went wrong')); setBusy(false); }
  };
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) void save(Math.round(gb * GB)); }}>
      <p className="text-sm text-muted">{t('Uses {used} in {n} files.', { used: fmtBytes(person.used), n: person.files })}</p>
      <div>
        <Label htmlFor="limit-gb" hint={t('up to {max}', { max: fmtBytes(data.totalMax) })}>{t('Space (GB)')}</Label>
        <Input id="limit-gb" inputMode="decimal" autoFocus value={text} onChange={(e) => setText(e.target.value)} />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {[-10, -1, 1, 10].map((d) => (
            <button key={d} type="button" onClick={() => setText(String(Math.max(0, +((Number.isFinite(gb) ? gb : 0) + d).toFixed(2))))}
              className="rounded-full bg-panel-2 px-3 py-1 text-sm hover:bg-hover">{d > 0 ? `+${d}` : d} GB</button>
          ))}
        </div>
        {valid && gb * GB < person.used && <p className="mt-1.5 text-xs text-danger">{t('Less than they use now: they can’t add files until they delete some.')}</p>}
        {!valid && text.trim() !== '' && <p className="mt-1.5 text-xs text-danger" role="alert">{t('Enter a size from 0 to {max}', { max: fmtBytes(data.totalMax) })}</p>}
      </div>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <div className="flex flex-col gap-2 sm:flex-row">
        {person.custom && <Button variant="outline" disabled={busy} onClick={() => void save(null)}>{t('Back to {max}', { max: fmtBytes(data.defaultMax) })}</Button>}
        <Button variant="secondary" className="flex-1" onClick={onClose}>{t('Cancel')}</Button>
        <Button type="submit" className="flex-1" disabled={!valid || busy}>{t('Save')}</Button>
      </div>
    </form>
  );
}
