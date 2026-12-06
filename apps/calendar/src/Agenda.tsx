// What's coming up: your events, festivals and fasts, day by day, month by month, from today on
// (the next six months at first, and more on asking), across the new year.
import { Fragment, useState } from 'react';
import { Repeat } from 'lucide-react';
import { locale, t } from '@sanga/i18n';
import { cn } from '@sanga/ui/utils';
import { obsName } from './panchang';
import { COLORS, KINDS, occurrenceTimes, today, type CalEvent } from './model';
import { clock, daysUntil, inWords, monthTitle, shortDay, upcomingTo, UPCOMING_MONTHS, useEvents, useObservances } from './util';

export function Agenda({ onDay, onEdit }: { onDay: (d: string) => void; onEdit: (e: CalEvent, day: string) => void }) {
  const [months, setMonths] = useState(UPCOMING_MONTHS);
  const from = today(), to = upcomingTo(from, months);
  const obs = useObservances(from, to);
  const events = useEvents(from, to);
  const days = [...new Set([...obs.keys(), ...events.keys()])].sort();
  const more = (
    <button onClick={() => setMonths((m) => m + UPCOMING_MONTHS)} className="mx-auto block rounded-full border border-line px-4 py-2 text-sm font-medium hover:bg-hover">
      {t('Show more')}
    </button>
  );
  if (!days.length) return (
    <div className="space-y-4">
      <p className="rounded-3xl border border-dashed border-line p-8 text-center text-sm text-muted">{t('Nothing coming up yet.')}</p>
      {more}
    </div>
  );
  return (
    <div className="space-y-4">
      <ol className="space-y-4">
        {days.map((d, i) => {
          const n = daysUntil(d, from);
          const newMonth = i > 0 && d.slice(0, 7) !== days[i - 1].slice(0, 7);
          return (
            <Fragment key={d}>
              {newMonth && <li className="px-1 pt-2 text-sm font-semibold tracking-wide text-muted uppercase" role="presentation">{monthTitle(d.slice(0, 7))}</li>}
              <li className="flex gap-3">
                <button onClick={() => onDay(d)} className="w-14 shrink-0 pt-1 text-center" aria-label={t('Open {day}', { day: shortDay(d) })}>
                  <span className={cn('block text-2xl leading-none font-bold tabular-nums', n === 0 && 'text-accent-ink')}>{Number(d.slice(8))}</span>
                  <span className="block text-xs text-muted uppercase">{new Date(`${d}T12:00:00`).toLocaleDateString(locale(), { weekday: 'short' })}</span>
                  <span className="block text-[10px] text-muted">{n <= 1 ? inWords(n) : new Date(`${d}T12:00:00`).toLocaleDateString(locale(), { month: 'short' })}</span>
                </button>
                <ul className="min-w-0 flex-1 space-y-1.5">
                  {(obs.get(d) || []).map((o) => (
                    <li key={o.id}>
                      <button onClick={() => onDay(d)} className={cn('flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-left text-sm',
                        o.group === 'festivals' || o.group === 'national' ? 'bg-rose-500/10' : 'bg-amber-500/10')}>
                        <span aria-hidden>{o.emoji}</span><span className="min-w-0 flex-1 truncate font-medium">{obsName(o)}</span>
                        {o.fast && <span className="shrink-0 text-xs text-muted">{t('Fast')}</span>}
                      </button>
                    </li>
                  ))}
                  {(events.get(d) || []).filter(({ e }) => !e.repeat?.group || e.kind !== 'fast' || !(obs.get(d) || []).some((o) => o.group === e.repeat?.group)).map(({ e, startDay }) => {
                    const c = COLORS[e.color] || COLORS.teal;
                    return (
                      <li key={e.id + startDay}>
                        <button onClick={() => onEdit(e, startDay)} className={cn('flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-left text-sm', c.soft)}>
                          <span className={cn('size-2 shrink-0 rounded-full', c.dot)} />
                          <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{e.title || t(KINDS[e.kind].label)}</b>{e.location ? <span className="text-muted"> · {e.location}</span> : null}</span>
                          {e.repeat && <Repeat className="size-3.5 shrink-0 text-muted" aria-label={t('Repeats')} />}
                          <span className="shrink-0 text-xs text-muted">{e.allDay ? t('All day') : clock(occurrenceTimes(e, startDay).start)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            </Fragment>
          );
        })}
      </ol>
      {more}
    </div>
  );
}
