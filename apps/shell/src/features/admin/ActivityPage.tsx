// Activity, on the More page for the admin only: who is on Sanga now, when each person last signed in and
// was last active, and each one's sign-ins, wrong passwords, sign-outs and app opens, with the device and
// where from. The server (admin.js, activity.js) checks it's the admin on every request; this page only
// hides itself from everyone else.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, Eye, KeyRound, LogIn, LogOut, Mail, MapPin, RotateCcw, Search, ShieldAlert, UserPlus } from 'lucide-react';
import { locale, t, tk, tn } from '@sanga/i18n';
import { Button, Spinner } from '@sanga/ui/button';
import { Input } from '@sanga/ui/input';
import { fmtClock, fmtDay, fmtListTime } from '@sanga/ui/format';
import { cn } from '@sanga/ui/utils';
import { api } from '../../lib/engine';
import { back } from '../../lib/nav';
import { deviceName, placeName } from '../../lib/device';
import type { DeviceHints, Place } from '../../lib/types';
import { useApp } from '../../state/app';
import { Avatar } from '../../components/Avatar';
import { AppTabs } from '../nav/AppTabs';

interface Person { u: string; name: string; created: number; online: boolean; connected: boolean; lastActive: number; lastSignin: number; devices: number }
interface People { people: Person[]; total: number; online: number }
interface Entry { id: string; u: string; kind: string; at: number; ip: string; ua: string; device: DeviceHints | null; session: string; loc: Place | null }
interface Page { items: Entry[]; names: Record<string, string>; next: number | null }

// What each kind of entry is called, its icon, and whether it's a warning.
const KINDS: Record<string, { label: string; icon: ReactNode; warn?: boolean }> = {
  signup: { label: tk('Created their account'), icon: <UserPlus /> },
  signin: { label: tk('Signed in'), icon: <LogIn /> },
  signin_failed: { label: tk('Wrong password'), icon: <ShieldAlert />, warn: true },
  signout: { label: tk('Signed out'), icon: <LogOut /> },
  signout_all: { label: tk('Signed out everywhere'), icon: <LogOut /> },
  signout_device: { label: tk('Signed out another device'), icon: <LogOut /> },
  closed: { label: tk('Signed out by closing the tab'), icon: <LogOut /> },
  password: { label: tk('Changed their password'), icon: <KeyRound /> },
  email: { label: tk('Changed their email'), icon: <Mail /> },
  open: { label: tk('Opened Sanga'), icon: <Eye /> },
};

const fmtDate = (ts: number) => new Date(ts).toLocaleString(locale() ?? [], { dateStyle: 'medium', timeStyle: 'short' });
const when = (ts: number) => fmtListTime(ts).toLowerCase();

export function ActivityPage() {
  const meLoaded = useApp((s) => !!s.me);
  const isAdmin = useApp((s) => !!s.me?.admin);
  const [view, setView] = useState<'people' | 'all'>('people');
  const [person, setPerson] = useState<Person | null>(null);
  const [people, setPeople] = useState<People | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0); // Refresh: loads the open list again

  const load = useCallback(async () => {
    setError('');
    try { setPeople(await api<People>('/api/admin/people')); }
    catch (e) { setError(e instanceof Error ? e.message : t('Something went wrong')); }
  }, []);
  useEffect(() => { if (isAdmin) void load(); else if (meLoaded) back(); }, [isAdmin, meLoaded, load]);
  const refresh = () => { void load(); setTick((n) => n + 1); };
  const open = (u: string, name = '') => setPerson(people?.people.find((p) => p.u === u) ?? { u, name, created: 0, online: false, connected: false, lastActive: 0, lastSignin: 0, devices: 0 });

  if (!isAdmin) return null;
  return (
    <section aria-label={t('Activity')} className="mx-auto flex h-[var(--app-h,100dvh)] max-w-[1600px] flex-col bg-bg md:border-x md:border-line">
      <header className="flex items-center gap-2 border-b border-line px-2 py-2">
        <button onClick={person ? () => setPerson(null) : back} aria-label={t('Back')} className="grid size-10 place-items-center rounded-full hover:bg-hover"><ArrowLeft className="size-5" /></button>
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{person ? person.name || person.u : t('Activity')}</h1>
        <button onClick={refresh} aria-label={t('Refresh')} className="grid size-10 place-items-center rounded-full hover:bg-hover"><RotateCcw className="size-4" /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-4 px-4 py-4 md:px-8">
          {error && <p className="rounded-xl bg-danger/10 p-3 text-sm text-danger" role="alert">{error}</p>}
          {person ? (
            <PersonView key={`${person.u}:${tick}`} p={person} />
          ) : (
            <>
              <div role="tablist" className="grid grid-cols-2 gap-1 rounded-full bg-panel-2 p-1">
                {(['people', 'all'] as const).map((v) => (
                  <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
                    className={cn('rounded-full py-2 text-sm font-medium', view === v ? 'bg-bg shadow-sm' : 'text-muted hover:text-ink')}>
                    {v === 'people' ? t('People') : t('Everything')}
                  </button>
                ))}
              </div>
              {view === 'people'
                ? (people ? <PeopleList data={people} onOpen={(p) => setPerson(p)} /> : !error && <Loading />)
                : <Feed key={tick} onOpen={open} />}
            </>
          )}
        </div>
      </div>
      <AppTabs />
    </section>
  );
}

const Loading = () => <div className="grid place-items-center py-16"><Spinner className="size-6 text-accent" /></div>;

function PeopleList({ data, onOpen }: { data: People; onOpen: (p: Person) => void }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return data.people.filter((p) => !s || p.u.includes(s) || p.name.toLowerCase().includes(s));
  }, [data, q]);
  return (
    <>
      <p className="text-sm text-muted">
        {tn(data.online, '{n} person on Sanga now', '{n} people on Sanga now')} · {tn(data.total, '{n} person in all', '{n} people in all')}
      </p>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
        <Input aria-label={t('Search people')} placeholder={t('Search people')} value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
      </div>
      <ul className="divide-y divide-line rounded-2xl border border-line">
        {shown.map((p) => (
          <li key={p.u}>
            <button onClick={() => onOpen(p)} className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-hover">
              <Avatar u={p.u} name={p.name || p.u} size={40} online={p.online} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{p.name || p.u} <span className="font-normal text-muted">@{p.u}</span></p>
                <p className={cn('truncate text-xs', p.online ? 'text-accent-ink' : 'text-muted')}>
                  {p.online ? t('On Sanga now') : p.lastActive ? t('Active {time}', { time: when(p.lastActive) }) : t('Not active yet')}
                </p>
                <p className="truncate text-xs text-muted">
                  {p.lastSignin ? t('Signed in {time}', { time: when(p.lastSignin) }) : t('No sign-in noted yet')}
                  {' · '}{tn(p.devices, '{n} device', '{n} devices')}
                </p>
              </div>
            </button>
          </li>
        ))}
        {!shown.length && <li className="px-3 py-6 text-center text-sm text-muted">{t('No one found')}</li>}
      </ul>
    </>
  );
}

function PersonView({ p }: { p: Person }) {
  return (
    <>
      <div className="flex items-center gap-3 rounded-2xl border border-line p-4">
        <Avatar u={p.u} name={p.name || p.u} size={52} online={p.online} />
        <div className="min-w-0 flex-1 text-sm">
          <p className="truncate font-medium">@{p.u}</p>
          <p className={p.online ? 'text-accent-ink' : 'text-muted'}>
            {p.online ? t('On Sanga now') : p.lastActive ? t('Active {time}', { time: when(p.lastActive) }) : t('Not active yet')}
          </p>
          {p.created > 0 && <p className="text-muted">{t('Joined {date}', { date: new Date(p.created).toLocaleDateString(locale() ?? []) })}</p>}
          <p className="text-muted">{tn(p.devices, 'Signed in on {n} device', 'Signed in on {n} devices')}</p>
        </div>
      </div>
      <Feed u={p.u} />
    </>
  );
}

/** Everyone's activity, or one person's (`u`), newest first, grouped by day, with "Show older". */
function Feed({ u, onOpen }: { u?: string; onOpen?: (u: string, name: string) => void }) {
  const [items, setItems] = useState<Entry[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  const more = useCallback(async (before?: number) => {
    setBusy(true); setError('');
    const q = new URLSearchParams();
    if (u) q.set('u', u);
    if (before) q.set('before', String(before));
    try {
      const r = await api<Page>(`/api/admin/activity?${q}`);
      setItems((old) => (before ? [...old, ...r.items] : r.items));
      setNames((old) => ({ ...old, ...r.names }));
      setNext(r.next);
    } catch (e) { setError(e instanceof Error ? e.message : t('Something went wrong')); }
    setBusy(false);
  }, [u]);
  useEffect(() => { void more(); }, [more]);

  const days = useMemo(() => {
    const out: { day: string; items: Entry[] }[] = [];
    for (const e of items) {
      const day = fmtDay(e.at);
      if (out.at(-1)?.day !== day) out.push({ day, items: [] });
      out.at(-1)!.items.push(e);
    }
    return out;
  }, [items]);

  if (busy && !items.length) return <Loading />;
  return (
    <div className="space-y-4">
      {error && <p className="rounded-xl bg-danger/10 p-3 text-sm text-danger" role="alert">{error}</p>}
      {!items.length && !error && <p className="py-10 text-center text-sm text-muted">{t('Nothing noted yet')}</p>}
      {days.map(({ day, items: list }) => (
        <div key={day}>
          <h2 className="mb-1.5 px-1 text-xs font-semibold tracking-wide text-muted uppercase">{day}</h2>
          <ul className="divide-y divide-line rounded-2xl border border-line">
            {list.map((e) => <Row key={e.id} e={e} name={names[e.u] || ''} onOpen={onOpen} />)}
          </ul>
        </div>
      ))}
      {next && (
        <Button variant="outline" className="w-full" disabled={busy} onClick={() => void more(next)}>
          {busy ? <Spinner className="size-4" /> : t('Show older')}
        </Button>
      )}
    </div>
  );
}

function Row({ e, name, onOpen }: { e: Entry; name: string; onOpen?: (u: string, name: string) => void }) {
  const k = KINDS[e.kind] ?? { label: e.kind, icon: <Eye /> };
  const place = placeName(e.loc);
  return (
    <li className="flex gap-3 px-3 py-3">
      <span className={cn('grid size-9 shrink-0 place-items-center rounded-full [&_svg]:size-4', k.warn ? 'bg-danger/12 text-danger' : 'bg-accent/12 text-accent-ink')}>{k.icon}</span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate">
            {onOpen && (
              <button onClick={() => onOpen(e.u, name)} className="mr-1 font-medium hover:underline">{name || e.u}</button>
            )}
            <span className={onOpen ? 'text-muted' : 'font-medium'}>{t(k.label)}</span>
          </span>
          <time dateTime={new Date(e.at).toISOString()} title={fmtDate(e.at)} className="shrink-0 text-xs text-muted tabular-nums">{fmtClock(e.at)}</time>
        </p>
        {e.ua && <p className="truncate text-xs text-muted">{deviceName(e.ua, e.device)}</p>}
        {(place || e.ip) && (
          <p className="flex items-center gap-1 truncate text-xs text-muted">
            {place && <MapPin className="size-3 shrink-0" />}
            <span className="truncate">{[place, e.ip && `IP ${e.ip}`, e.loc?.isp].filter(Boolean).join(' · ')}</span>
          </p>
        )}
      </div>
    </li>
  );
}
