import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doneDates, lastWeighIn, streak } from './habits.js';

test('ticks become done dates; deleted ones do not count', () => {
  const map = doneDates([
    { habit_id: 'a', date: '2026-11-30' },
    { habit_id: 'a', date: '2026-11-30' }, // two devices, same day
    { habit_id: 'a', date: '2026-11-29', deleted_at: '2026-11-29T20:00:00Z' },
    { habit_id: 'b', date: '2026-11-28' },
  ]);
  assert.deepEqual([...map.get('a')], ['2026-11-30']);
  assert.deepEqual([...map.get('b')], ['2026-11-28']);
});

test('a streak counts days in a row; today still open does not break it', () => {
  const dates = new Set(['2026-11-27', '2026-11-28', '2026-11-29']);
  assert.equal(streak(dates, '2026-11-30'), 3); // not ticked today yet
  assert.equal(streak(new Set([...dates, '2026-11-30']), '2026-11-30'), 4);
  assert.equal(streak(dates, '2026-12-01'), 0); // a whole day missed
  assert.equal(streak(new Set(['2026-11-30', '2026-11-28']), '2026-11-30'), 1);
  assert.equal(streak(undefined, '2026-11-30'), 0);
});

test('the last weigh-in', () => {
  assert.deepEqual(lastWeighIn([
    { kind: 'weight', date: '2026-11-28', value: 75.2 },
    { kind: 'weight', date: '2026-11-30', value: 74.9 },
    { kind: 'waist', date: '2026-12-01', value: 84 },
    { kind: 'weight', date: '2026-12-01', value: 70, deleted_at: 'x' },
  ]), { value: 74.9, date: '2026-11-30' });
  assert.equal(lastWeighIn([]), null);
});
