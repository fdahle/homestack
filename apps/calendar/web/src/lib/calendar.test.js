import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, byDay, layoutDay, MAX_AGENDA_DAYS, onDay, plusHour, step, viewRange, weekStart } from './calendar.js';

test('weeks start on Monday; a month view is six weeks from the Monday before the 1st', () => {
  assert.equal(weekStart('2026-12-03'), '2026-11-30');
  assert.equal(weekStart('2026-12-06'), '2026-11-30');
  assert.equal(weekStart('2026-11-30'), '2026-11-30');
  const month = viewRange('month', '2026-12-17');
  assert.deepEqual([month.from, month.to, month.days.length], ['2026-11-30', '2027-01-10', 42]);
  assert.deepEqual(viewRange('week', '2026-12-03').days.at(-1), '2026-12-06');
  assert.deepEqual([viewRange('agenda', '2026-12-03').from, viewRange('agenda', '2026-12-03').to], ['2026-12-03', '2027-01-01']);
});

test('stepping: a week, a month (the 31st doesn\'t skip February), the agenda\'s length', () => {
  assert.equal(step('week', '2026-12-03', 1), '2026-12-10');
  assert.equal(addMonths('2027-01-31', 1), '2027-02-01');
  assert.equal(step('month', '2026-12-17', -1), '2026-11-01');
  assert.equal(step('agenda', '2026-12-03', 1), '2027-01-02');
});

const ev = (title, start, end, allDay = false) => ({ title, start, end, all_day: allDay });

test('on a day: all-day by days; timed when it touches the day, not ending at midnight', () => {
  assert.equal(onDay(ev('Konferenz', '2026-12-08', '2026-12-10', true), '2026-12-10'), true);
  assert.equal(onDay(ev('Konferenz', '2026-12-08', '2026-12-10', true), '2026-12-11'), false);
  const party = ev('Party', '2026-12-05T21:00', '2026-12-06T02:00');
  assert.equal(onDay(party, '2026-12-06'), true);
  const late = ev('Spät', '2026-12-05T22:00', '2026-12-06T00:00');
  assert.equal(onDay(late, '2026-12-06'), false);
  const list = byDay([ev('B', '2026-12-05T10:00', '2026-12-05T11:00'), ev('A', '2026-12-05', '2026-12-05', true)], ['2026-12-05']);
  assert.deepEqual(list.get('2026-12-05').map((e) => e.title), ['A', 'B']);
});

test('week boxes: overlapping meetings side by side, the rest full width, cut at midnight', () => {
  const boxes = layoutDay([
    ev('Workshop', '2026-12-03T13:00', '2026-12-03T15:30'),
    ev('Paket', '2026-12-03T13:30', '2026-12-03T14:00'),
    ev('Release', '2026-12-03T15:00', '2026-12-03T15:45'),
    ev('Abendessen', '2026-12-03T19:30', '2026-12-03T22:00'),
    ev('Nacht', '2026-12-02T23:00', '2026-12-03T01:00'),
  ], '2026-12-03');
  const by = Object.fromEntries(boxes.map((b) => [b.event.title, b]));
  assert.deepEqual([by.Nacht.top, by.Nacht.height], [0, 60]);
  assert.deepEqual([by.Workshop.left, by.Workshop.width], [0, 0.5]);
  assert.deepEqual([by.Paket.left, by.Paket.width], [0.5, 0.5]);
  // Release starts after Paket ended: it takes Paket's column
  assert.equal(by.Release.left, 0.5);
  assert.deepEqual([by.Abendessen.left, by.Abendessen.width, by.Abendessen.top], [0, 1, 19.5 * 60]);
});

test('plusHour adds an hour and caps late 23:xx times at 23:59 instead of zero duration', () => {
  assert.equal(plusHour('09:00'), '10:00');
  assert.equal(plusHour('22:30'), '23:30');
  assert.equal(plusHour('23:00'), '23:59');
  assert.equal(plusHour('23:30'), '23:59');
  assert.equal(plusHour('23:59'), '23:59');
  assert.equal(MAX_AGENDA_DAYS, 366);
});
