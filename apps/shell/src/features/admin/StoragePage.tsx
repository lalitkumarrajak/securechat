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
  used: number; totalMax: number; totalDefault: number; totalCustom: boolean; given: number; defaultMax: number; defaultDefault: number; defaultCustom: boolean; users: Person[]; people: number;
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
  const [editingTotal, setEditingTotal] = useState(false);
  const [editingDefault, setEditingDefault] = useState(false);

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
                <div className="mt-4 border-t border-line pt-3">
                  <p className="text-sm">{t('Given out: {given} of {total}', { given: fmtBytes(data.given), total: fmtBytes(data.totalMax) })}</p>
                  <div className="mt-2"><Bar used={data.given} max={data.totalMax} /></div>
                  <p className="mt-2 text-xs text-muted">
                    {data.given > data.totalMax
                      ? t('More than the total: if everyone filled their space, Drive would be full before that.')
                      : t('{left} not given to anyone yet', { left: fmtBytes(data.totalMax - data.given) })}
                  </p>
                </div>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <Button variant="outline" className="sm:flex-1" onClick={() => setEditingTotal(true)}>{t('Change total space')}</Button>
                  <Button variant="outline" className="sm:flex-1" onClick={() => setEditingDefault(true)}>{t('Change space for each person')}</Button>
                </div>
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
      {data && (
        <SizeDialog open={!!editing} title={editing ? t('Space for {name}', { name: editing.name || editing.u }) : ''} key={editing?.u ?? ''}
          current={editing?.max ?? 0} cap={data.totalMax} used={editing?.used ?? 0} files={editing?.files ?? 0}
          reset={editing?.custom ? data.defaultMax : null} onClose={() => setEditing(null)}
          onSave={async (max) => { await api('/api/admin/storage', { u: editing!.u, max }); setEditing(null); void load(); }} />
      )}
      {data && (
        <SizeDialog open={editingDefault} title={t('Space for each person')} current={data.defaultMax}
          note={t('For everyone you haven’t given their own space.')} cap={data.totalMax} reset={data.defaultCustom ? data.defaultDefault : null} onClose={() => setEditingDefault(false)}
          onSave={async (max) => { await api('/api/admin/storage/default', { max }); setEditingDefault(false); void load(); }} />
      )}
      {data && (
        <SizeDialog open={editingTotal} title={t('Total space for everyone')} current={data.totalMax} used={data.used} unit="TB"
          cap={drive?.limit ?? 1024 ** 5} reset={data.totalCustom ? data.totalDefault : null} onClose={() => setEditingTotal(false)}
          onSave={async (max) => { await api('/api/admin/storage/total', { max }); setEditingTotal(false); void load(); }} />
      )}
      <AppTabs />
    </section>
  );
}

const UNITS = { GB, TB: 1024 ** 4 };
// A save that may fail: its message is shown in the form.
interface SaveSize { (max: number | null): Promise<unknown> }

/** A size to type in (GB, or TB for the total), with quick steps, a "back to the default" and Save. */
function SizeDialog({ open, title, current, cap, used, files, note, unit = 'GB', reset, onSave, onClose }: {
  open: boolean; title: string; current: number; cap: number; used?: number; files?: number; note?: string; unit?: keyof typeof UNITS;
  reset: number | null; onSave: SaveSize; onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }} title={title}>
      {open && <SizeForm current={current} cap={cap} used={used} files={files} note={note} unit={unit} reset={reset} onSave={onSave} onClose={onClose} />}
    </Dialog>
  );
}

function SizeForm({ current, cap, used, files, note, unit, reset, onSave, onClose }: {
  current: number; cap: number; used?: number; files?: number; note?: string; unit: keyof typeof UNITS;
  reset: number | null; onSave: SaveSize; onClose: () => void;
}) {
  const size = UNITS[unit];
  const [text, setText] = useState(String(+(current / size).toFixed(2)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const n = Number(text.replace(',', '.'));
  const valid = text.trim() !== '' && Number.isFinite(n) && n >= 0 && n * size <= cap;
  const save = async (max: number | null) => {
    setBusy(true); setError('');
    try { await onSave(max); }
    catch (e) { setError(e instanceof Error ? e.message : t('Something went wrong')); setBusy(false); }
  };
  const steps = unit === 'TB' ? [-1, -0.5, 0.5, 1] : [-10, -1, 1, 10];
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) void save(Math.round(n * size)); }}>
      <p className="text-sm text-muted">{note ?? (files != null ? t('Uses {used} in {n} files.', { used: fmtBytes(used ?? 0), n: files }) : t('In use now: {used}', { used: fmtBytes(used ?? 0) }))}</p>
      <div>
        <Label htmlFor="limit-size" hint={t('up to {max}', { max: fmtBytes(cap) })}>{unit === 'TB' ? t('Space (TB)') : t('Space (GB)')}</Label>
        <Input id="limit-size" inputMode="decimal" autoFocus value={text} onChange={(e) => setText(e.target.value)} />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {steps.map((d) => (
            <button key={d} type="button" onClick={() => setText(String(Math.max(0, +((Number.isFinite(n) ? n : 0) + d).toFixed(2))))}
              className="rounded-full bg-panel-2 px-3 py-1 text-sm hover:bg-hover">{d > 0 ? `+${d}` : d} {unit}</button>
          ))}
        </div>
        {valid && used != null && n * size < used && <p className="mt-1.5 text-xs text-danger">{files != null ? t('Less than they use now: they can’t add files until they delete some.') : t('Less than is used now: no one can add files until some are deleted.')}</p>}
        {!valid && text.trim() !== '' && <p className="mt-1.5 text-xs text-danger" role="alert">{t('Enter a size from 0 to {max}', { max: fmtBytes(cap) })}</p>}
      </div>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <div className="flex flex-col gap-2 sm:flex-row">
        {reset != null && <Button variant="outline" disabled={busy} onClick={() => void save(null)}>{t('Back to {max}', { max: fmtBytes(reset) })}</Button>}
        <Button variant="secondary" className="sm:flex-1" onClick={onClose}>{t('Cancel')}</Button>
        <Button type="submit" className="sm:flex-1" disabled={!valid || busy}>{t('Save')}</Button>
      </div>
    </form>
  );
}
