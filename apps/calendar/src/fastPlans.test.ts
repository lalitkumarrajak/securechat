// Repeating fasts: which days they fall on, and that each day is logged on its own.
import { describe, expect, it } from 'vitest';
import { observances } from './panchang';
import { describeRepeat, newFast, occurrences, valid, type CalEvent, type FastLog } from './model';
import { endWith, groupRepeat, logFor, newPlan, occurrenceLog, planOf, planRef, skipDay, stopFrom } from './fastPlans';

const DELHI = { lat: 28.6139, lon: 77.209 };
// Far enough ahead that a new day's log is always "planned".
const monday = (start = '2030-01-07') => newPlan(newFast(start, 'Monday fast'), { freq: 'weekly', interval: 1, days: [1] });
const byId = (...list: CalEvent[]) => Object.fromEntries(list.map((e) => [e.id, e]));
const logs = (...list: FastLog[]) => Object.fromEntries(list.map((f) => [f.id, f]));

describe('which days', () => {
  it('every Monday', () => {
    expect(occurrences(monday(), '2030-01-01', '2030-01-31', DELHI)).toEqual(['2030-01-07', '2030-01-14', '2030-01-21', '2030-01-28']);
  });

  it('every Ekadashi: the calendar’s own Ekadashi days, from the first one on', () => {
    const e = newPlan(newFast('2030-03-10', 'Ekadashi'), groupRepeat('ekadashi'));
    const ek = observances(2030, DELHI).filter((o) => o.group === 'ekadashi' && o.day >= '2030-03-10').map((o) => o.day);
    expect(ek.length).toBeGreaterThan(15);
    expect(occurrences(e, '2030-01-01', '2030-12-31', DELHI)).toEqual(ek);
  });

  it('every Pradosh across the new year, judged at dusk like the calendar’s list', () => {
    const e = newPlan(newFast('2029-11-01', 'Pradosh'), groupRepeat('pradosh'));
    const want = [...observances(2029, DELHI), ...observances(2030, DELHI)].filter((o) => o.group === 'pradosh' && o.day >= '2029-12-01' && o.day <= '2030-02-28').map((o) => o.day);
    expect(occurrences(e, '2029-12-01', '2030-02-28', DELHI)).toEqual(want);
  });

  it('a set number of times', () => {
    const e = newPlan(newFast('2030-01-01', 'Ekadashi'), { ...groupRepeat('ekadashi'), count: 3 });
    expect(occurrences(e, '2030-01-01', '2030-12-31', DELHI)).toEqual(observances(2030, DELHI).filter((o) => o.group === 'ekadashi').slice(0, 3).map((o) => o.day));
  });

  it('says what it is', () => {
    expect(describeRepeat(groupRepeat('ekadashi'), '2030-01-01')).toBe('Every Ekadashi');
  });
});

describe('each day on its own', () => {
  it('logging one day leaves the others planned', () => {
    const e = monday();
    const kept = { ...occurrenceLog(e, '2030-01-14', {}), status: 'kept' as const, notes: 'fruit only' };
    const fasts = logs(kept);
    expect(logFor(e, '2030-01-14', fasts)).toBe(kept);
    expect(logFor(e, '2030-01-21', fasts)).toBeUndefined();
    const next = occurrenceLog(e, '2030-01-21', fasts);
    expect([next.status, next.notes, next.name]).toEqual(['planned', '', 'Monday fast']);
    expect(next.id).not.toBe(kept.id);
    expect(next.ref).not.toBe(kept.ref);
    expect(occurrences(e, '2030-01-01', '2030-01-31', DELHI)).toHaveLength(4); // the plan itself is unchanged
  });

  it('a day’s log has the same id on every device', () => {
    const e = monday();
    expect(occurrenceLog(e, '2030-01-14', {}).id).toBe(occurrenceLog(e, '2030-01-14', {}).id);
  });

  it('finds the plan a log belongs to', () => {
    const e = monday();
    const ek = newPlan(newFast('2030-01-01', 'Ekadashi'), groupRepeat('ekadashi'));
    const day = occurrences(ek, '2030-01-01', '2030-02-28', DELHI)[1];
    const events = byId(e, ek);
    expect(planOf(occurrenceLog(e, '2030-01-14', {}), events, DELHI)?.id).toBe(e.id);
    // "every Ekadashi" points at the calendar's own Ekadashi, so a log from its card belongs too
    expect(planRef(ek, day)).toBe(`ekadashi-${day}`);
    expect(planOf(newFast(day, 'Shattila Ekadashi', `ekadashi-${day}`), events, DELHI)?.id).toBe(ek.id);
    expect(planOf(newFast('2030-01-14', 'Monday fast'), events, DELHI)).toBeUndefined();
  });
});

describe('changing and stopping', () => {
  it('skipping one day keeps the rest', () => {
    const e = skipDay(monday(), '2030-01-14');
    expect(occurrences(e, '2030-01-01', '2030-01-31', DELHI)).toEqual(['2030-01-07', '2030-01-21', '2030-01-28']);
    expect(planOf(occurrenceLog(monday(), '2030-01-14', {}), byId(e), DELHI)).toBeUndefined();
  });

  it('stopping from a day ends it the day before; from the first day there is nothing left', () => {
    expect(occurrences(stopFrom(monday(), '2030-01-21')!, '2030-01-01', '2030-03-31', DELHI)).toEqual(['2030-01-07', '2030-01-14']);
    expect(stopFrom(monday(), '2030-01-07')).toBeNull();
  });

  it('no longer repeating after a day keeps that day', () => {
    expect(occurrences(endWith(monday(), '2030-01-14'), '2030-01-01', '2030-03-31', DELHI)).toEqual(['2030-01-07', '2030-01-14']);
  });
});

describe('stored and synced', () => {
  const sealed = (x: object) => JSON.parse(JSON.stringify(x));
  it('a repeating fast survives the check on arrival', () => {
    const e = newPlan(newFast('2030-01-01', 'Ekadashi'), groupRepeat('ekadashi'));
    const back = valid(sealed(e), e.id) as CalEvent;
    expect(back.repeat).toEqual({ freq: 'tithi', interval: 1, tithi: 11, group: 'ekadashi' });
    expect(back.kind).toBe('fast');
  });
  it('an unknown group falls back to its plain tithi rule', () => {
    const e = { ...monday(), repeat: { freq: 'tithi', interval: 1, tithi: 11, group: 'nonsense' } };
    expect((valid(sealed(e), e.id) as CalEvent).repeat).toEqual({ freq: 'tithi', interval: 1, tithi: 11 });
  });
  it('old fast logs still read as before', () => {
    const old = { id: 'abcdefgh12345678', type: 'fast', day: '2025-06-06', name: 'Nirjala Ekadashi', ref: 'ekadashi-2025-06-06', status: 'kept', fastType: 'nirjala', notes: '', created: 1, edited: 2 };
    expect(valid(sealed(old), old.id)).toEqual({ ...old, brokeAt: undefined });
  });
});
