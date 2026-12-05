import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchEvents } from './search.js';

const ev = (uid, title, start, location = '') => ({ uid, title, start, end: start, all_day: start.length === 10, location });
const events = [
  ev('team#2026-11-26T10:00', 'Team-Meeting', '2026-11-26T10:00'),
  ev('team#2026-12-03T10:00', 'Team-Meeting', '2026-12-03T10:00'),
  ev('team#2026-12-10T10:00', 'Team-Meeting', '2026-12-10T10:00'),
  ev('k#2026-12-04T09:00', 'Kundentermin Müller', '2026-12-04T09:00', 'Hafenstraße 12'),
  ev('s#2026-12-05T11:00', 'Steuerberatung', '2026-12-05T11:00'),
  ev('x#2026-12-06', 'Konferenz', '2026-12-06', 'Berlin'),
];
const now = new Date('2026-12-03T12:00:00');

test('a repeating meeting once: the next time it is on; the day opens in the list', () => {
  const { hits } = searchEvents(events, 'team', now);
  assert.deepEqual(hits.map((h) => [h.title, h.path]), [['Team-Meeting', '/?day=2026-12-03&event=team%232026-12-03T10%3A00']]);
});

test('umlauts and ß either way; the title before the place', () => {
  assert.deepEqual(searchEvents(events, 'muller', now).hits.map((h) => h.title), ['Kundentermin Müller']);
  assert.deepEqual(searchEvents(events, 'strasse', now).hits.map((h) => h.detail), ['2026-12-04 09:00 · Hafenstraße 12']);
  assert.deepEqual(searchEvents(events, 'be', now).hits.map((h) => h.title), ['Steuerberatung', 'Konferenz']);
});

test('a query too short or too long is refused', () => {
  for (const q of ['', 'a', 'x'.repeat(101), undefined]) assert.throws(() => searchEvents(events, q, now), /bad_query/);
});

test('in-app search supports details, limit and description matching', () => {
  const withDesc = [
    ...events,
    { uid: 'd#2026-12-07T14:00', title: 'Besprechung', start: '2026-12-07T14:00', end: '2026-12-07T15:00', all_day: false, location: '', description: 'Budgetplanung 2027', source: { type: 'own', id: 1 } },
  ];
  const res = searchEvents(withDesc, 'budget', now, { limit: 20, details: true });
  assert.equal(res.hits.length, 1);
  assert.deepEqual(res.hits[0].day, '2026-12-07');
  assert.deepEqual(res.hits[0].source, { type: 'own', id: 1 });
});
