import { useMemo, useState } from 'react';
import { Repeat as RepeatIcon } from 'lucide-react';
import { Button } from '@sanga/ui/button';
import { Dialog } from '@sanga/ui/dialog';
import { Input, Label, Textarea } from '@sanga/ui/input';
import { sdk } from '@sanga/sdk';
import { cn } from '@sanga/ui/utils';
import { locale, t } from '@sanga/i18n';
import { dayStart, GROUPS, tithiAt } from './panchang';
import { sunTimes } from './astro';
import { describeRepeat, newEvent, remove, save, today, useCal, type FastLog, type FastStatus, type FastType, type Repeat } from './model';
import { endWith, newPlan, planOf, planRef, refGroup, skipDay, stopFrom } from './fastPlans';
import { FAST_TYPES, STATUS } from './fasts';
import { RepeatPicker } from './RepeatPicker';

/** Log a fast, or change how one went; plan it to repeat, or change or stop one that repeats. */
export function FastSheet({ fast, onClose }: { fast: FastLog | null; onClose: () => void }) {
  return fast ? <Sheet key={fast.id} fast={fast} onClose={onClose} /> : null;
}

function Sheet({ fast, onClose }: { fast: FastLog; onClose: () => void }) {
  const place = useCal((s) => s.settings.place);
  // The repeating fast this day belongs to, if any: its name and repeat are shared by all its days.
  const [plan] = useState(() => planOf(fast, useCal.getState().events, place));
  const [f, setF] = useState(fast);
  const [repeat, setRepeat] = useState<Repeat | null>(plan?.repeat ?? null);
  const [repeatOpen, setRepeatOpen] = useState(false);
  const set = (p: Partial<FastLog>) => setF({ ...f, ...p });
  const exists = !!useCal.getState().fasts[f.id];
  // A fast from the calendar's own list (an Ekadashi, Karva Chauth…): it can repeat only as its
  // kind ("every Ekadashi"); festivals come round on the calendar by themselves.
  const obsRef = !plan && f.ref && !f.ref.startsWith('plan:') ? f.ref : undefined;
  const group = plan ? plan.repeat?.group : refGroup(obsRef);
  const canRepeat = !!plan || !obsRef || !!group;
  const start = plan ? plan.start.slice(0, 10) : f.day;
  const tithi = useMemo(() => tithiAt(sunTimes(dayStart(start), place).rise), [start, place]);
  const date = new Date(`${f.day}T12:00:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
  const groupName = group && t(GROUPS.find((g) => g.id === group)?.label ?? group);
  // A day of a repeating fast is only written down once there's something to keep: how it went,
  // or a day already past.
  const logIt = exists || f.day < today() || f.status !== fast.status || f.fastType !== fast.fastType || f.notes !== fast.notes || f.brokeAt !== fast.brokeAt;

  const submit = () => {
    if (plan) {
      const named = group ? plan : { ...plan, title: f.name };
      const next = repeat ? { ...named, repeat } : endWith(named, f.day);
      if (next.title !== plan.title || JSON.stringify(next.repeat) !== JSON.stringify(plan.repeat)) save(next);
      if (logIt) save(f);
    } else if (repeat) {
      const p = newPlan({ ...f, name: groupName || f.name }, repeat);
      save(p);
      if (logIt || f.name !== fast.name) save({ ...f, ref: obsRef ?? planRef(p, f.day), id: exists ? f.id : `${p.id}-${f.day}` });
    } else save(f);
    onClose();
  };

  const del = async () => {
    if (plan) {
      if (await sdk().confirm({ title: t('Skip just this day?'), description: t('Only {date} is skipped. The other days stay.', { date }), confirmText: t('Skip this day') })) {
        save(skipDay(plan, f.day));
        if (exists) remove(f);
        onClose();
        return;
      }
      if (!(await sdk().confirm({ title: t('Stop this fast from {date} on?', { date }), description: t('Days you already logged stay in your log.'), confirmText: t('Stop repeating'), destructive: true }))) return;
      // Days from here on that were only planned go with it (found before the plan changes).
      const s = useCal.getState();
      const planned = Object.values(s.fasts).filter((x) => !x.deleted && x.day >= f.day && x.status === 'planned' && planOf(x, s.events, place)?.id === plan.id);
      const next = stopFrom(plan, f.day);
      if (next) save(next); else remove(plan);
      planned.forEach(remove);
      onClose();
      return;
    }
    if (await sdk().confirm({ title: t('Remove this fast from your log?'), confirmText: t('Remove'), destructive: true })) { remove(f); onClose(); }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={exists ? t('Your fast') : t('Track a fast')}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div><Label htmlFor="f-name">{t('Fast')}</Label><Input id="f-name" value={f.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder={t('e.g. Monday fast, Navratri day 3')} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label htmlFor="f-day">{t('Day')}</Label><Input id="f-day" type="date" value={f.day} required disabled={!!plan} onChange={(e) => e.target.value && set({ day: e.target.value })} /></div>
          <div><Label htmlFor="f-broke">{t('Broke it at')}</Label><Input id="f-broke" type="time" value={f.brokeAt || ''} onChange={(e) => set({ brokeAt: e.target.value || undefined })} /></div>
        </div>
        {canRepeat && (
          <div className="rounded-2xl border border-line/70">
            <button type="button" onClick={() => setRepeatOpen(!repeatOpen)} aria-expanded={repeatOpen} className="flex w-full items-center gap-3 p-3 text-left">
              <RepeatIcon className="size-5 text-muted" />
              <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{t('Repeat')}</span>
                <span className="block truncate text-sm text-muted">{plan && !repeat ? t('Stop repeating after this day') : describeRepeat(repeat, start)}</span></span>
            </button>
            {repeatOpen && <RepeatPicker e={{ ...(plan ?? newEvent(f.day, 'fast')), repeat }} tithi={tithi} group={group} noneLabel={plan ? t('Stop repeating after this day') : undefined} onChange={setRepeat} />}
          </div>
        )}
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{t('How did it go?')}</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('How did it go?')}>
            {(Object.keys(STATUS) as FastStatus[]).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={f.status === s} onClick={() => set({ status: s })}
                className={cn('rounded-full border px-3 py-1.5 text-sm font-medium', f.status === s ? 'border-accent bg-accent/12 text-accent-ink' : 'border-line hover:bg-hover')}>
                {STATUS[s].emoji} {t(STATUS[s].label)}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{t('Kind of fast')}</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('Kind of fast')}>
            {(Object.keys(FAST_TYPES) as FastType[]).map((ft) => (
              <button key={ft} type="button" role="radio" aria-checked={f.fastType === ft} onClick={() => set({ fastType: ft })}
                className={cn('rounded-full border px-3 py-1.5 text-sm', f.fastType === ft ? 'border-amber-500 bg-amber-500/12 font-medium' : 'border-line hover:bg-hover')}>
                {t(FAST_TYPES[ft])}
              </button>
            ))}
          </div>
        </fieldset>
        <div><Label htmlFor="f-notes">{t('Notes')}</Label><Textarea id="f-notes" rows={3} value={f.notes} maxLength={4000} onChange={(e) => set({ notes: e.target.value })} placeholder={t('What you ate, how you felt…')} /></div>
        <div className="flex items-center gap-2">
          {(exists || plan) && <Button variant="ghost" className="text-danger" onClick={del}>{t('Remove')}</Button>}
          <Button type="submit" className="ml-auto">{t('Save')}</Button>
        </div>
      </form>
    </Dialog>
  );
}
