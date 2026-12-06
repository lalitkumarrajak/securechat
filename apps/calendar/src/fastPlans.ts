// Repeating fasts: a fast you keep again and again ("Monday fast", "every Ekadashi") is one
// calendar event of the kind 'fast' with a repeat, so it shows on every day it falls on and older
// versions of the app still read it as a repeating event. How each day went is its own fast log,
// linked to that day by `ref`, so logging one day never touches the others. A day nobody has
// logged yet has no record at all: it's planned until you say how it went.
import { addDays } from './panchang';
import type { Place } from './astro';
import { isRepeatGroup, newEvent, newFast, occurrences, REPEAT_GROUPS, type CalEvent, type FastLog, type Repeat, type RepeatGroup } from './model';

export const isPlan = (e: CalEvent) => e.kind === 'fast' && !!e.repeat && !e.deleted;

/** What a day's log of a repeating fast points at: for "every Ekadashi" the calendar's own
 *  Ekadashi that day (so it counts in the streak like any other), otherwise the plan and the day. */
export const planRef = (e: CalEvent, day: string) => (e.repeat?.group ? `${e.repeat.group}-${day}` : `plan:${e.id}:${day}`);

/** The group of a monthly fast an observance id names ("ekadashi-2026-12-20"), if it can repeat. */
export function refGroup(ref?: string): RepeatGroup | undefined {
  const m = ref && /^([a-z]+)-\d{4}-\d\d-\d\d$/.exec(ref);
  return m && isRepeatGroup(m[1]) ? m[1] : undefined;
}

/** The repeating fast a log belongs to, if it still falls on that day. */
export function planOf(f: FastLog, events: Record<string, CalEvent>, place: Place): CalEvent | undefined {
  if (!f.ref) return undefined;
  const m = /^plan:([\w-]+):\d{4}-\d\d-\d\d$/.exec(f.ref);
  const list = m ? [events[m[1]]].filter(Boolean) : refGroup(f.ref) ? Object.values(events).filter((e) => e.repeat?.group === refGroup(f.ref)) : [];
  return list.find((e) => isPlan(e) && planRef(e, f.day) === f.ref && occurrences(e, f.day, f.day, place).includes(f.day));
}

/** That day's log of a repeating fast, if it has one. */
export function logFor(e: CalEvent, day: string, fasts: Record<string, FastLog>) {
  const ref = planRef(e, day);
  return Object.values(fasts).find((f) => !f.deleted && f.ref === ref && f.day === day);
}

/** That day's log, or a fresh one to fill in. Its id comes from the plan and the day, so two of
 *  your devices logging the same day write the same record instead of two. */
export function occurrenceLog(e: CalEvent, day: string, fasts: Record<string, FastLog>, name = e.title): FastLog {
  return logFor(e, day, fasts) ?? { ...newFast(day, name, planRef(e, day)), id: `${e.id}-${day}` };
}

/** A new repeating fast from the fast being planned. Its reminder is the fast one (the evening
 *  before, at the time in settings), so it needs none of its own. */
export function newPlan(f: FastLog, repeat: Repeat): CalEvent {
  return { ...newEvent(f.day, 'fast'), title: f.name, repeat, reminders: [] };
}

/** "Every Ekadashi" (or the other monthly fasts) as a repeat. */
export const groupRepeat = (group: RepeatGroup): Repeat => ({ freq: 'tithi', interval: 1, tithi: REPEAT_GROUPS[group], group });

/** Leave one day out; the other days stay. */
export const skipDay = (e: CalEvent, day: string): CalEvent => ({ ...e, skip: [...new Set([...(e.skip || []), day])].sort() });

/** End the repeating with the day before `day` (null: it would have no days left, so remove it). */
export function stopFrom(e: CalEvent, day: string): CalEvent | null {
  if (!e.repeat || day <= e.start.slice(0, 10)) return null;
  const until = addDays(day, -1);
  return { ...e, repeat: { ...e.repeat, until: e.repeat.until && e.repeat.until < until ? e.repeat.until : until } };
}

/** End the repeating with `day` itself: it no longer repeats after that. */
export function endWith(e: CalEvent, day: string): CalEvent {
  return e.repeat ? { ...e, repeat: { ...e.repeat, until: e.repeat.until && e.repeat.until < day ? e.repeat.until : day } } : e;
}

/** The next day (from `from` on) a repeating fast falls on, within about a year. */
export const nextDay = (e: CalEvent, from: string, place: Place) => occurrences(e, from, addDays(from, 400), place)[0];
