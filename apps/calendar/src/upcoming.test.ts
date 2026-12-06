// The upcoming list: from a day in December it reaches past the new year, to Maha Shivratri and Holi.
import { describe, expect, it } from 'vitest';
import { observancesBetween, upcomingTo, UPCOMING_MONTHS } from './util';
import { DEFAULT_SETTINGS } from './model';

const DELHI = { lat: 28.6139, lon: 77.209 };
const all = (from: string, to: string) => [...observancesBetween(from, to, DELHI, DEFAULT_SETTINGS.show, 'purnimanta').values()].flat();

describe('upcoming', () => {
  it('from 6 Dec 2026 shows Makar Sankranti, Maha Shivratri and Holi 2027, in order', () => {
    const from = '2026-12-06', list = all(from, upcomingTo(from, UPCOMING_MONTHS));
    const day = (id: string) => list.find((o) => o.id.startsWith(id + '-'))?.day;
    expect(day('sankranti-9')).toBe('2027-01-15');
    expect(day('maha-shivratri')).toBe('2027-03-06');
    expect(day('holi')).toBe('2027-03-22');
    expect(list.map((o) => o.day)).toEqual([...list.map((o) => o.day)].sort());
    expect(list[0].day >= from).toBe(true);
  });
  it('a range longer than a year misses no year in between', () => {
    const days = all('2026-12-01', '2028-01-31').filter((o) => o.id.startsWith('diwali-')).map((o) => o.day);
    expect(days).toEqual(['2027-10-29']);
  });
  it('reaches whole months ahead', () => {
    expect(upcomingTo('2026-12-06', 6)).toBe('2027-06-05');
  });
});
