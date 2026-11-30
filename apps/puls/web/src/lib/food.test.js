import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayTarget, dayTotals, kcalState, latestWeight, mealKey, mealLibrary, slotFor, suggest, usual, garminBurn } from './food.js';

const meal = (text, fields = {}) => ({ text, date: '2026-11-30', time: '08:00', slot: 'breakfast', kcal: 400, protein: 20, quality: 'ok', quality_note: '', items: [], estimate: 'done', deleted_at: null, ...fields });

test('slotFor: the time decides the meal', () => {
  assert.equal(slotFor('07:30'), 'breakfast');
  assert.equal(slotFor('12:45'), 'lunch');
  assert.equal(slotFor('16:00'), 'snack');
  assert.equal(slotFor('19:10'), 'dinner');
  assert.equal(slotFor('23:30'), 'snack');
});

test('mealKey: case, spaces and a full stop at the end do not matter', () => {
  assert.equal(mealKey('  2 Brötchen  mit Käse. '), '2 brötchen mit käse');
});

test('mealLibrary: one entry per meal, the latest numbers, the usual slot', () => {
  const lib = mealLibrary([
    meal('Müsli mit Milch', { date: '2026-11-28', kcal: 450 }),
    meal('müsli mit milch', { date: '2026-11-29', kcal: 480 }),
    meal('Müsli mit Milch', { date: '2026-11-20', slot: 'snack', kcal: 300 }),
    meal('Pizza', { estimate: 'pending', kcal: null }),
    meal('Kuchen', { deleted_at: '2026-11-30T10:00:00Z' }),
  ]);
  assert.equal(lib.length, 1);
  assert.equal(lib[0].kcal, 480);
  assert.equal(lib[0].uses, 3);
  assert.equal(lib[0].slot, 'breakfast');
  assert.equal(lib[0].last, '2026-11-29');
});

test('suggest and usual: what was typed first, then the most used', () => {
  const lib = mealLibrary([
    meal('Brot mit Käse'), meal('Brot mit Käse'),
    meal('Käsebrot mit Gurke'),
    meal('Brötchen mit Marmelade', { slot: 'breakfast' }), meal('Brötchen mit Marmelade'), meal('Brötchen mit Marmelade'),
  ]);
  assert.deepEqual(suggest(lib, 'brot').map((e) => e.text), ['Brot mit Käse', 'Käsebrot mit Gurke']);
  assert.deepEqual(suggest(lib, 'käse').map((e) => e.text), ['Käsebrot mit Gurke', 'Brot mit Käse']);
  assert.deepEqual(suggest(lib, 'k'), []);
  assert.deepEqual(usual(lib, 'breakfast').map((e) => e.text), ['Brötchen mit Marmelade', 'Brot mit Käse']);
});

test('dayTotals: sums, and quality weighted by kcal', () => {
  const day = dayTotals([
    meal('Salat mit Hähnchen', { kcal: 600, protein: 45, quality: 'good' }),
    meal('Kaffee', { kcal: 5, protein: 0, quality: 'poor' }),
    meal('Pizza', { kcal: null, protein: null, quality: null, estimate: 'pending' }),
  ]);
  assert.deepEqual(day, { kcal: 605, protein: 45, quality: 'good', meals: 3, pending: 1 });
  assert.equal(dayTotals([]).quality, null);
  assert.equal(dayTotals([meal('Chips', { kcal: 500, quality: 'poor' }), meal('Apfel', { kcal: 80, quality: 'good' })]).quality, 'poor');
});

test('dayTarget: a range around base + offset; protein needs a weight', () => {
  const t = dayTarget({ baseKcal: 2200, offsetKcal: -300, proteinPerKg: 1.6 }, 74);
  assert.deepEqual(t, { kcal: 1900, burn: null, low: 1710, high: 2000, protein: 118 });
  assert.equal(dayTarget({ baseKcal: 2200, offsetKcal: 0, proteinPerKg: 1.6 }).protein, null);
  assert.equal(kcalState(1500, t), 'under');
  assert.equal(kcalState(1800, t), 'in');
  assert.equal(kcalState(2100, t), 'over');
});

test('latestWeight: the newest weight that is not deleted', () => {
  assert.equal(latestWeight([
    { kind: 'weight', date: '2026-11-20', value: 75 },
    { kind: 'weight', date: '2026-11-29', value: 74.2 },
    { kind: 'weight', date: '2026-11-30', value: 70, deleted_at: 'x' },
    { kind: 'waist', date: '2026-11-30', value: 80 },
  ]), 74.2);
  assert.equal(latestWeight([]), null);
});

test('with Garmin the target follows what you burn: resting (median of the week before) + active today', () => {
  const days = [
    { date: '2026-11-23', resting_kcal: 2000, active_kcal: 900 },
    { date: '2026-11-25', resting_kcal: 2100, active_kcal: 300 },
    { date: '2026-11-27', resting_kcal: 1980, active_kcal: 500 },
    { date: '2026-11-29', resting_kcal: 2050, active_kcal: 400 },
    { date: '2026-11-30', resting_kcal: 1100, active_kcal: 350, as_of: '2026-11-30T13:05:00.000Z' }, // still growing
  ];
  const burn = garminBurn(days, '2026-11-30');
  assert.deepEqual(burn, { resting: 2025, active: 350, kcal: 2375, asOf: '2026-11-30T13:05:00.000Z' });
  const target = dayTarget({ baseKcal: 2500, offsetKcal: -300, proteinPerKg: 1.6 }, 75, burn);
  assert.equal(target.kcal, 2080);
  assert.equal(target.burn, burn);
  // Too few days before: the base from the settings
  assert.equal(garminBurn(days, '2026-11-26'), null);
  assert.equal(dayTarget({ baseKcal: 2500, offsetKcal: 0, proteinPerKg: 1.6 }, null, null).kcal, 2500);
});
