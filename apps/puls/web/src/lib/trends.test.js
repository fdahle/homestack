import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datesFrom, loadOf, movingAverage, nudges, series, summarize, trendData, valueOn, weekDays, weekly } from './trends.js';

const SETTINGS = { goal: 'hold', offsetKcal: 0, baseKcal: 2000, proteinPerKg: 1.5 };
// Thursday 3 December 2026; its week starts on Monday 30 November
const TODAY = '2026-12-03';
const meal = (date, kcal, protein, quality = 'good') => ({ date, kcal, protein, quality, estimate: 'done', text: 'x' });

test('a measurement series: one value per day, the latest written; the value on a day; a 7-day average', () => {
  const points = series([
    { kind: 'weight', date: '2026-11-30', value: 80, updated_at: '1' },
    { kind: 'weight', date: '2026-11-30', value: 79, updated_at: '2' },
    { kind: 'weight', date: '2026-11-20', value: 81 },
    { kind: 'waist', date: '2026-11-25', value: 90 },
    { kind: 'weight', date: '2026-11-25', value: 70, deleted_at: 'x' },
  ], 'weight');
  assert.deepEqual(points.map((p) => [p.date, p.value]), [['2026-11-20', 81], ['2026-11-30', 79]]);
  assert.equal(valueOn(points, '2026-11-19'), null);
  assert.equal(valueOn(points, '2026-11-29'), 81);
  assert.equal(valueOn(points, '2026-12-03'), 79);
  const avg = movingAverage([{ date: '2026-11-01', value: 80 }, { date: '2026-11-03', value: 79 }, { date: '2026-11-09', value: 77 }]);
  assert.deepEqual(avg.map((p) => p.avg), [80, 79.5, 78]);
  assert.equal(datesFrom('2026-11-29', '2026-12-01').length, 3);
});

test('a week: food over the days that are over, against each day target; training up to today; Garmin; habits', () => {
  const data = trendData({
    meals: [
      meal('2026-11-30', 1900, 120), // in range (1800–2100), protein 120 ≥ 120
      meal('2026-12-01', 2500, 80, 'poor'), // over
      meal('2026-12-02', 1000, 60, 'ok'), // under
      meal('2026-12-03', 3000, 10), // today: not counted yet
      { ...meal('2026-12-02', 900, 50), deleted_at: 'x' },
    ],
    sessions: [
      { date: '2026-12-01', sport_id: 'run', minutes: 40, effort: 4, distance_m: 8000 },
      { date: '2026-12-03', sport_id: 'gym', minutes: 60 }, // no effort: counts as 3
      { date: '2026-11-29', sport_id: 'run', minutes: 30, effort: 2 }, // last week
    ],
    days: [
      { date: '2026-12-01', sleep_min: 420, rhr: 50, hrv: 60, steps: 10000, stress: 28 },
      { date: '2026-12-03', sleep_min: 360, rhr: 54, hrv: 50, steps: 2000, stress: 55 }, // steps & stress of today don't count
    ],
    measurements: [{ kind: 'weight', date: '2026-11-01', value: 80 }, { kind: 'weight', date: '2026-12-02', value: 79 }, { kind: 'waist', date: '2026-11-20', value: 88 }],
    ticks: [{ habit_id: 'h', date: '2026-11-30' }, { habit_id: 'h', date: '2026-12-03' }],
    habits: [{ id: 'h', name: 'Wasser', icon: '💧' }],
  });
  const w = summarize(data, '2026-11-30', '2026-12-06', SETTINGS, TODAY);
  assert.equal(w.days, 4);
  assert.deepEqual({ ...w.food, shares: undefined }, {
    days: 3, kcal: 1800, protein: 87, low: 1800, high: 2100, proteinTarget: 120,
    inRange: 1, over: 1, under: 1, proteinMet: 1, proteinDays: 3, quality: 'ok', shares: undefined, nutrients: null,
  });
  assert.ok(Math.abs(w.food.shares.poor - 2500 / 5400) < 1e-9);
  assert.equal(w.training.count, 2);
  assert.equal(w.training.minutes, 100);
  assert.equal(w.training.load, 40 * 4 + 60 * 3);
  assert.equal(w.training.distance, 8000);
  assert.deepEqual(w.recovery, { sleep: 390, sleepDays: 2, sleepScore: null, hrv: 55, rhr: 52, steps: 10000, stress: 28 });
  assert.deepEqual(w.body, [
    { kind: 'weight', first: 80, last: 79, change: -1, change28: -1, measured: true },
    { kind: 'waist', first: 88, last: 88, change: 0, change28: null, measured: false },
  ]);
  assert.deepEqual(w.habits, [{ id: 'h', name: 'Wasser', icon: '💧', done: 2, of: 4 }]);
  assert.equal(loadOf({ minutes: 10 }), 30);

  const days = weekDays(data, '2026-11-30', SETTINGS, TODAY);
  assert.equal(days.length, 7);
  assert.equal(days[3].today, true);
  assert.equal(days[3].food.kcal, 3000);
  assert.equal(days[4].future, true);
  assert.equal(days[4].food, null);
  assert.equal(days[1].minutes, 40);
});

test('weeks in a row, oldest first, ending with this one', () => {
  const data = trendData({ sessions: [{ date: '2026-11-17', minutes: 30, effort: 2 }] });
  const weeks = weekly(data, SETTINGS, TODAY, 4);
  assert.deepEqual(weeks.map((w) => w.start), ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
  assert.deepEqual(weeks.map((w) => w.training.load), [0, 60, 0, 0]);
  assert.equal(weeks[3].days, 4);
  assert.equal(weeks[0].recovery, null);
});

const week = ({ food = {}, training = {}, recovery = null, body = [] } = {}) => ({
  food: { days: 0, over: 0, inRange: 0, proteinMet: 0, proteinDays: 0, shares: null, ...food },
  training: { count: 0, load: 0, ...training },
  recovery,
  body,
});

test('nudges: gentle, the warnings first, at most three, a good word kept', () => {
  const before = [week({ training: { count: 3, load: 300 }, recovery: { rhr: 50, hrv: 60 } }), week({ training: { count: 2, load: 300 }, recovery: { rhr: 50, hrv: 60 } })];
  const keys = (list) => list.map((n) => n.key);

  assert.deepEqual(nudges(week(), [], {}), []);
  assert.deepEqual(keys(nudges(week({ food: { proteinDays: 4, proteinMet: 1, days: 4 } }), before, { elapsed: 3 })), ['proteinLow']);
  // Nothing trained by Friday, after weeks with training; not on a Tuesday
  assert.deepEqual(keys(nudges(week(), before, { elapsed: 5 })), ['noTraining']);
  assert.deepEqual(keys(nudges(week(), before, { elapsed: 2 })), []);
  // Much more load than lately; resting heart rate up, HRV down, short nights
  const hard = week({ training: { count: 6, load: 600 }, recovery: { rhr: 56, hrv: 50, sleep: 380, sleepDays: 5 } });
  const all = nudges(hard, before, { elapsed: 7 });
  assert.deepEqual(keys(all), ['loadJump', 'sleepShort', 'rhrUp']);
  assert.deepEqual(all[0].params, { pct: 100 });
  assert.deepEqual(all[1].params, { h: 6, m: '20' });
  // A good word keeps its place
  const mixed = nudges(week({ food: { days: 5, inRange: 5, proteinDays: 5, proteinMet: 5 }, training: { count: 6, load: 600 }, recovery: { rhr: 56, hrv: 50 } }), before, {});
  assert.deepEqual(mixed.map((n) => n.tone), ['warn', 'warn', 'good']);
  assert.equal(mixed[2].key, 'proteinGood');
  // The weight against the goal
  const heavier = week({ body: [{ kind: 'weight', change28: 0.8 }] });
  assert.deepEqual(keys(nudges(heavier, [], { goal: 'lose' })), ['weightUp']);
  assert.deepEqual(keys(nudges(heavier, [], { goal: 'gain' })), ['weightGained']);
  assert.deepEqual(keys(nudges(heavier, [], { goal: 'hold' })), []);
});
