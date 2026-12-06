// Fasts: what's coming (one tap to plan one), the fasts you keep on repeat, this year's record for each kind you follow (kept,
// partly, broken), your Ekadashi streak, and the log of every fast with how it went.
import { useMemo } from 'react';
import { Flame, Repeat } from 'lucide-react';
import { Button } from '@sanga/ui/button';
import { cn } from '@sanga/ui/utils';
import { t, tn } from '@sanga/i18n';
import { addDays, GROUPS, obsName, observances, type Group, type Observance } from './panchang';
import { describeRepeat, newFast, save, today, useCal, type CalEvent, type FastLog } from './model';
import { FAST_TYPES, STATUS } from './fasts';
import { isPlan, logFor, nextDay, occurrenceLog, planRef } from './fastPlans';
import { inWords, daysUntil, shortDay, useEvents, useObservances } from './util';

export function FastTracker({ onOpen }: { onOpen: (f: FastLog) => void }) {
  const fasts = useCal((s) => s.fasts);
  const place = useCal((s) => s.settings.place);
  const show = useCal((s) => s.settings.show);
  const now = today();
  const year = Number(now.slice(0, 4));
  const coming = useObservances(now, addDays(now, 30));
  const comingEvents = useEvents(now, addDays(now, 30));
  const events = useCal((s) => s.events);
  const plans = useMemo(() => Object.values(events).filter(isPlan).map((e) => ({ e, next: nextDay(e, now, place) })).filter((p) => p.next)
    .sort((a, b) => a.next!.localeCompare(b.next!)), [events, now, place]);
  const logs = useMemo(() => Object.values(fasts).filter((f) => !f.deleted).sort((a, b) => b.day.localeCompare(a.day)), [fasts]);
  const byRef = useMemo(() => new Map(logs.filter((f) => f.ref).map((f) => [f.ref!, f])), [logs]);

  // This year so far, per kind of fast you follow.
  const stats = useMemo(() => {
    const past = observances(year, place).filter((o) => o.fast && o.day <= now && show.includes(o.group));
    const groups = [...new Set(past.map((o) => o.group))];
    return groups.map((g) => {
      const list = past.filter((o) => o.group === g);
      const kept = list.filter((o) => byRef.get(o.id)?.status === 'kept').length;
      const partial = list.filter((o) => byRef.get(o.id)?.status === 'partial').length;
      return { g, total: list.length, kept, partial };
    }).filter((x) => x.total > 0);
  }, [year, place, now, show, byRef]);

  // Ekadashis kept in a row, latest first.
  const streak = useMemo(() => {
    const ek = [...observances(year - 1, place), ...observances(year, place)].filter((o) => o.group === 'ekadashi' && o.day <= now).reverse();
    let n = 0;
    for (const o of ek) { if (byRef.get(o.id)?.status === 'kept') n++; else if (o.day !== now) break; }
    return n;
  }, [year, place, now, byRef]);

  const upcoming = [...coming.values()].flat().filter((o) => o.fast);
  // Days of your repeating fasts in the next 30 days: on the calendar's own fast that day if it's
  // listed (an Ekadashi), otherwise on their own.
  const planDays = [...comingEvents].flatMap(([day, list]) => list.filter(({ e, startDay }) => isPlan(e) && startDay === day).map(({ e }) => ({ e, day, ref: planRef(e, day) })));
  const items: ({ o: Observance; day: string } | { p: { e: CalEvent; day: string }; day: string })[] = [
    ...upcoming.map((o) => ({ o, day: o.day })),
    ...planDays.filter((p) => !upcoming.some((o) => o.id === p.ref)).map((p) => ({ p, day: p.day })),
  ].sort((a, b) => a.day.localeCompare(b.day));
  const chip = (log: FastLog | undefined, open: () => void) => (
    <button onClick={open} className={cn('rounded-full px-3 py-1 text-sm font-medium', STATUS[log?.status ?? 'planned'].tone)}>{t(STATUS[log?.status ?? 'planned'].label)}</button>
  );

  return (
    <div className="space-y-4">
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="col-span-2 flex items-center gap-4 rounded-3xl p-4 text-white shadow-md sm:col-span-1" style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706 60%, #b45309)' }}>
          <Flame className="size-9 shrink-0" />
          <div><p className="text-3xl font-bold tabular-nums">{streak}</p><p className="text-sm text-white/85">{tn(streak, 'Ekadashi kept in a row', 'Ekadashis kept in a row')}</p></div>
        </div>
        {stats.slice(0, 5).map((s) => (
          <div key={s.g} className="rounded-3xl border border-line/70 bg-panel p-4 shadow-sm">
            <p className="text-sm text-muted">{t(GROUPS.find((x) => x.id === s.g)?.label ?? s.g)} · {year}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{s.kept}<span className="text-base font-medium text-muted"> {t('of {total}', { total: s.total })}</span></p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-panel-2" aria-hidden>
              <div className="h-full rounded-full bg-green-500" style={{ width: `${(s.kept / s.total) * 100}%` }} />
            </div>
            {s.partial > 0 && <p className="mt-1 text-xs text-muted">{t('and {n} partly', { n: s.partial })}</p>}
          </div>
        ))}
      </section>

      <section>
        <h3 className="mb-2 px-1 font-semibold">{t('Coming up')}</h3>
        {!items.length ? <p className="px-1 text-sm text-muted">{t('No fasts in the next 30 days among the kinds you follow (Settings).')}</p> : (
          <ul className="space-y-2">
            {items.map((it) => {
              if ('p' in it) {
                const { e, day } = it.p;
                return (
                  <li key={e.id + day} className="flex items-center gap-3 rounded-2xl border border-line/70 bg-panel p-3 shadow-sm">
                    <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-amber-500/12 text-xl" aria-hidden>🙏</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{e.title || t('Fast')}</span>
                      <span className="text-sm text-muted">{shortDay(day)} · {inWords(daysUntil(day, now))}</span>
                    </span>
                    {chip(logFor(e, day, fasts), () => onOpen(occurrenceLog(e, day, fasts)))}
                  </li>
                );
              }
              const o = it.o;
              const log = byRef.get(o.id);
              const plan = planDays.find((p) => p.ref === o.id);
              return (
                <li key={o.id} className="flex items-center gap-3 rounded-2xl border border-line/70 bg-panel p-3 shadow-sm">
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-amber-500/12 text-xl" aria-hidden>{o.emoji}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{obsName(o)}</span>
                    <span className="text-sm text-muted">{shortDay(o.day)} · {inWords(daysUntil(o.day, now))}</span>
                  </span>
                  {log ? chip(log, () => onOpen(log)) : plan ? chip(undefined, () => onOpen(occurrenceLog(plan.e, o.day, fasts, obsName(o))))
                    : <Button size="sm" variant="outline" onClick={() => save(newFast(o.day, obsName(o), o.id))}>{t('Plan it')}</Button>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {plans.length > 0 && (
        <section>
          <h3 className="mb-2 px-1 font-semibold">{t('Repeating fasts')}</h3>
          <ul className="space-y-2">
            {plans.map(({ e, next }) => (
              <li key={e.id}>
                <button onClick={() => onOpen(occurrenceLog(e, next!, fasts))} className="flex w-full items-center gap-3 rounded-2xl border border-line/70 bg-panel p-3 text-left shadow-sm hover:bg-hover">
                  <Repeat className="size-5 shrink-0 text-amber-600" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{e.title || t('Fast')}</span>
                    <span className="block truncate text-sm text-muted">{describeRepeat(e.repeat, e.start)}</span>
                  </span>
                  <span className="shrink-0 text-sm text-muted">{t('Next: {day}', { day: shortDay(next!) })}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <div className="mb-2 flex items-center px-1">
          <h3 className="flex-1 font-semibold">{t('Your fasts')}</h3>
          <Button size="sm" variant="ghost" onClick={() => onOpen(newFast(now, ''))}>{t('+ Log a fast')}</Button>
        </div>
        {!logs.length ? <p className="px-1 text-sm text-muted">{t('Fasts you track show here, with how each one went.')}</p> : (
          <ul className="space-y-2">
            {logs.map((f) => (
              <li key={f.id}>
                <button onClick={() => onOpen(f)} className="flex w-full items-center gap-3 rounded-2xl border border-line/70 bg-panel p-3 text-left shadow-sm hover:bg-hover">
                  <span className="text-xl" aria-hidden>{STATUS[f.status].emoji}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{f.name || t('Fast')}</span>
                    <span className="block truncate text-sm text-muted">{shortDay(f.day)} · {t(FAST_TYPES[f.fastType])}{f.brokeAt ? ` · ${t('broke at {time}', { time: f.brokeAt })}` : ''}{f.notes ? ` · ${f.notes}` : ''}</span>
                  </span>
                  <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold', STATUS[f.status].tone)}>{t(STATUS[f.status].label)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export type { Group, Observance };
