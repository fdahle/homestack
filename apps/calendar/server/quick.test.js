import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine } from './quick.js';

// 2026-12-03 is a Thursday
const today = '2026-12-03';
const p = (text) => parseLine(text, { today });

test('a day and a time from one line; the rest is the title', () => {
  assert.deepEqual(p('Zahnarzt Fr 14:30'), { title: 'Zahnarzt', all_day: false, start: '2026-12-04T14:30', end: '2026-12-04T15:30' });
  assert.deepEqual(p('Team-Essen morgen 12-13 Uhr'), { title: 'Team-Essen', all_day: false, start: '2026-12-04T12:00', end: '2026-12-04T13:00' });
  assert.deepEqual(p('Urlaub 24.12.'), { title: 'Urlaub', all_day: true, start: '2026-12-24', end: '2026-12-24' });
  assert.deepEqual(p('Friseur um 9 Uhr'), { title: 'Friseur', all_day: false, start: '2026-12-03T09:00', end: '2026-12-03T10:00' });
  assert.deepEqual(p('call with Ben tomorrow at 2pm'), { title: 'call with Ben', all_day: false, start: '2026-12-04T14:00', end: '2026-12-04T15:00' });
});

test('a weekday is the next one, today included; a past day without a year is next year\'s', () => {
  assert.equal(p('Yoga Donnerstag 18:00').start, '2026-12-03T18:00');
  assert.equal(p('Markt am Sa').start, '2026-12-05');
  assert.equal(p('Neujahr 1.1.').start, '2027-01-01');
  assert.equal(p('Termin 2027-02-03 10:15').start, '2027-02-03T10:15');
});

test('"so" and "do" stay words; a late time ends at 23:59; nothing found is today, all day', () => {
  assert.deepEqual(p('So ein Tag'), { title: 'So ein Tag', all_day: true, start: today, end: today });
  assert.equal(p('Kino 23:30').end, '2026-12-03T23:59');
  assert.equal(p('Abgabe 31.02.').title, 'Abgabe 31.02.');
});
