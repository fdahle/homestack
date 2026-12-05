import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayNutrients, dayTarget, dayTotals, foodLabel, foodsFromItems, foodsIn, fromFoods, fromLibrary, garminBurn, kcalState, latestWeight, mealKey, mealLibrary, parseQuantity, per100Values, portionValues, slotFor, suggest, suggestFoods, typingPart, usual, weightTrend, withFood } from './food.js';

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

// --- your foods ---

const food = (name, kcal, protein, fields = {}) => ({ id: `${fields.brand || ''}${name}`, name, kcal, protein, deleted_at: null, ...fields });
const FOODS = [
  food('Brötchen', 140, 5, { portion_name: 'Stück', portion_amount: 60, quality: 'ok', carbs: 27, sugar: 1 }),
  food('Gouda', 110, 7, { quality: 'ok', fat: 9 }),
  food('Kaffee mit Milch', 30, 2, { quality: 'good' }),
  food('Ei', 80, 7),
  food('200 g Quark', 140, 24),
  food('Quark', 70, 12, { basis: '100', unit: 'g' }),
  food('Milch', 64, 3.4, { basis: '100', unit: 'ml', fat: 3.5 }),
  food('Club Sandwich', 240, 11, { basis: '100', brand: 'AH to go', portion_name: 'Stück', portion_amount: 180, quality: 'ok' }),
  food('Club Sandwich', 400, 18, { brand: 'Bäckerei' }),
];

test('parseQuantity: how many portions, or how much in g / ml', () => {
  assert.deepEqual(parseQuantity('2 Brötchen'), { count: 2, amount: null, unit: null, name: 'Brötchen' });
  assert.deepEqual(parseQuantity('2x Ei'), { count: 2, amount: null, unit: null, name: 'Ei' });
  assert.deepEqual(parseQuantity('½ Avocado'), { count: 0.5, amount: null, unit: null, name: 'Avocado' });
  assert.deepEqual(parseQuantity('1,5 Brötchen'), { count: 1.5, amount: null, unit: null, name: 'Brötchen' });
  assert.deepEqual(parseQuantity('2 Scheiben Brot'), { count: 2, amount: null, unit: null, name: 'Brot' });
  assert.deepEqual(parseQuantity('150 g Quark'), { count: 1, amount: 150, unit: 'g', name: 'Quark' });
  assert.deepEqual(parseQuantity('150g Quark'), { count: 1, amount: 150, unit: 'g', name: 'Quark' });
  assert.deepEqual(parseQuantity('0,3 l Milch'), { count: 1, amount: 300, unit: 'ml', name: 'Milch' });
  assert.deepEqual(parseQuantity('2 Gouda'), { count: 2, amount: null, unit: null, name: 'Gouda' });
  assert.deepEqual(parseQuantity('1 Lachs'), { count: 1, amount: null, unit: null, name: 'Lachs' });
  assert.deepEqual(parseQuantity('Brötchen'), { count: 1, amount: null, unit: null, name: 'Brötchen' });
  assert.deepEqual(parseQuantity('500 Brötchen'), { count: 1, amount: null, unit: null, name: '500 Brötchen' });
});

test('a food per portion or per 100: one gives the other with the portion size', () => {
  const [brot, , , , , quark, , ah] = FOODS;
  assert.equal(portionValues(brot).kcal, 140);
  assert.equal(per100Values(brot).kcal, 233);
  assert.equal(per100Values(brot).carbs, 45);
  assert.equal(portionValues(quark), null);
  assert.equal(per100Values(quark).protein, 12);
  assert.equal(portionValues(ah).kcal, 432);
  assert.equal(portionValues(ah).protein, 19.8);
  assert.equal(per100Values(FOODS[1]), null);
});

test('fromFoods: a meal of known foods gets their numbers, amounts multiply', () => {
  const m = fromFoods('2 Brötchen, Gouda, Kaffee mit Milch', FOODS);
  assert.equal(m.kcal, 280 + 110 + 30);
  assert.equal(m.protein, 10 + 7 + 2);
  assert.equal(m.fat, 9);
  assert.equal(m.carbs, 54);
  assert.equal(m.salt, null);
  assert.deepEqual(m.items.map((it) => [it.name, it.kcal]), [['2 Brötchen', 280], ['Gouda', 110], ['Kaffee mit Milch', 30]]);
  // "mit" and "und" split a part that isn't a food itself; case and a full stop don't matter
  assert.equal(fromFoods('brötchen mit gouda und 2x Ei.', FOODS).kcal, 140 + 110 + 160);
  // A food named with its amount is that food; grams of a food per 100, or with a portion size
  assert.equal(fromFoods('200 g Quark + Ei', FOODS).protein, 31);
  assert.equal(fromFoods('150 g Quark', FOODS).kcal, 105);
  assert.equal(fromFoods('120 g Brötchen', FOODS).kcal, 280);
  assert.equal(fromFoods('0,3 l Milch', FOODS).fat, 10.5);
});

test('fromFoods: brands, and the quality of the parts weighted by kcal', () => {
  assert.equal(fromFoods('AH to go Club Sandwich', FOODS).kcal, 432);
  assert.equal(fromFoods('Bäckerei Club Sandwich', FOODS).kcal, 400);
  // Without the brand: the one without a brand, else one of them
  assert.ok([432, 400].includes(fromFoods('Club Sandwich', FOODS).kcal));
  assert.equal(fromFoods('Kaffee mit Milch', FOODS).quality, 'good');
  assert.equal(fromFoods('2 Brötchen, Kaffee mit Milch', FOODS).quality, 'ok');
  assert.equal(fromFoods('Ei', FOODS).quality, null);
});

test('fromFoods: one unknown part, or grams of a food without a size, and Claude (or you) decide', () => {
  assert.equal(fromFoods('Brötchen, Nutella', FOODS), null);
  assert.equal(fromFoods('Brötchen mit Nutella', FOODS), null);
  assert.equal(fromFoods('100 g Gouda', FOODS), null);
  assert.equal(fromFoods('2 Quark', FOODS), null);
  assert.equal(fromFoods('', FOODS), null);
  assert.equal(fromFoods('Brötchen', []), null);
  // Deleted foods and foods without numbers don't count
  assert.equal(fromFoods('Gouda', [food('Gouda', 110, 7, { deleted_at: '2026-12-01T00:00:00Z' })]), null);
  assert.equal(fromFoods('Gouda', [food('Gouda', null, null)]), null);
  assert.equal(fromFoods('Gouda', [food('Gouda', 110, null)]).protein, null);
});

test('foodsFromItems: per portion, or per 100 when the part says grams; each food once', () => {
  assert.deepEqual(foodsFromItems([
    { name: '2 Brötchen', kcal: 280, protein: 10, carbs: 54, quality: 'ok' },
    { name: '150 g Quark', kcal: 105, protein: 18 },
    { name: 'Gouda', kcal: 110, protein: 7 },
    { name: 'gouda', kcal: 120, protein: 8 },
    { name: 'Butter', kcal: null, protein: null },
    { name: '', kcal: 10, protein: 0 },
  ]), [
    { name: 'Brötchen', kcal: 140, protein: 5, fat: null, sat_fat: null, carbs: 27, sugar: null, fiber: null, salt: null, basis: 'portion', unit: 'g', quality: 'ok' },
    { name: 'Quark', kcal: 70, protein: 12, fat: null, sat_fat: null, carbs: null, sugar: null, fiber: null, salt: null, basis: '100', unit: 'g', quality: null },
    { name: 'Gouda', kcal: 110, protein: 7, fat: null, sat_fat: null, carbs: null, sugar: null, fiber: null, salt: null, basis: 'portion', unit: 'g', quality: null },
  ]);
});

test('foodsIn: your foods among the parts, for Claude, saying what the values are for', () => {
  assert.deepEqual(foodsIn('2 Brötchen mit Nutella, 150 g Quark, AH to go Club Sandwich', FOODS).map((f) => [f.name, f.kcal]), [
    ['Brötchen (1 Stück, 60 g)', 140],
    ['Quark (100 g)', 70],
    ['AH to go Club Sandwich (1 Stück, 180 g)', 432],
  ]);
  assert.deepEqual(foodsIn('Pho', FOODS), []);
});

test('typingPart and withFood: the part being typed, and completing it', () => {
  assert.deepEqual(typingPart('Brötchen, 2 Go'), { before: 'Brötchen, ', amount: '2 ', query: 'Go' });
  assert.deepEqual(typingPart('Brötchen mit Gou'), { before: 'Brötchen mit ', amount: '', query: 'Gou' });
  assert.deepEqual(typingPart('150 g Qu'), { before: '', amount: '150 g ', query: 'Qu' });
  assert.deepEqual(typingPart('Brö'), { before: '', amount: '', query: 'Brö' });
  assert.equal(withFood('Brötchen, 2 Go', food('Gouda', 110, 7)), 'Brötchen, 2 Gouda, ');
  assert.equal(withFood('Brö', food('Brötchen', 140, 5)), 'Brötchen, ');
  assert.equal(withFood('Brötchen,Gou', food('Gouda', 110, 7)), 'Brötchen, Gouda, ');
  assert.equal(withFood('Club', FOODS[7]), 'AH to go Club Sandwich, ');
});

test('suggestFoods: your foods for the part being typed, by name or brand', () => {
  assert.deepEqual(suggestFoods(FOODS, 'Brötchen, 2 kaf').map((f) => f.name), ['Kaffee mit Milch']);
  assert.deepEqual(suggestFoods(FOODS, 'Brö').map((f) => f.name), ['Brötchen']);
  assert.deepEqual(suggestFoods(FOODS, 'ah to').map(foodLabel), ['AH to go Club Sandwich']);
  assert.deepEqual(suggestFoods(FOODS, 'club').map(foodLabel).sort(), ['AH to go Club Sandwich', 'Bäckerei Club Sandwich']);
  assert.deepEqual(suggestFoods(FOODS, 'Brötchen, '), []);
  assert.deepEqual(suggestFoods(FOODS, 'Gouda'), []);
});

test('mealLibrary: a meal put together from your foods is in it too, with its label', () => {
  const lib = mealLibrary([meal('Brötchen, Gouda', { estimate: 'foods', kcal: 250, fat: 9 })]);
  assert.equal(lib[0].kcal, 250);
  assert.equal(fromLibrary(lib[0]).fat, 9);
});

test('dayNutrients: sums the rest of the label across live meals, null when none have them', () => {
  assert.equal(dayNutrients([meal('Apfel')]), null);
  assert.deepEqual(dayNutrients([
    meal('Quark', { fat: 0.5, carbs: 10, fiber: 2.3 }),
    meal('Brot', { fat: 2.1, carbs: 30, salt: 1.1 }),
    meal('Gelöscht', { fat: 50, deleted_at: '2026-11-30T10:00:00Z' }),
  ]), { fat: 2.6, sat_fat: null, carbs: 40, sugar: null, fiber: 2.3, salt: 1.1 });
});

test('weightTrend: 7-day average up to the latest weigh-in on or before date', () => {
  const weights = [
    { kind: 'weight', date: '2026-11-10', value: 78 },
    { kind: 'weight', date: '2026-11-26', value: 75 },
    { kind: 'weight', date: '2026-11-28', value: 76 },
    { kind: 'weight', date: '2026-11-30', value: 74.6 },
  ];
  assert.equal(weightTrend(weights), 75.2);
  assert.equal(weightTrend(weights, '2026-11-28'), 75.5);
  assert.equal(weightTrend(weights, '2026-11-20'), 78);
  assert.equal(weightTrend([]), null);
});
