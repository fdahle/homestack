import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from './db.js';
import { createLink } from './link.js';

// Monday 30 November 2026, 12:40 local time
const NOW = new Date(2026, 10, 30, 12, 40);

function setup({ estimate = async () => ({ kcal: 500, protein: 30, quality: 'good', quality_note: 'gut', items: [] }), aiOn = true } = {}) {
  const store = openDatabase(':memory:');
  const asked = [];
  const link = createLink({
    puls: store.puls,
    target: store.target,
    estimate: (meal) => {
      asked.push(meal);
      return estimate(meal);
    },
    aiOn: () => aiOn,
    now: () => NOW,
    waitMs: 200,
  });
  return { store, link, asked };
}

const at = '2026-11-20T10:00:00.000Z';
const add = (store, kind, fields) => {
  const id = randomUUID();
  store.puls.write([{ kind, id, patch: { created_at: at, updated_at: at, ...fields } }]);
  return id;
};
const meal = (date, text, kcal, slot = 'lunch') => ({ date, time: '12:30', slot, text, kcal, protein: 30, quality: 'good', quality_note: '', items: [], estimate: 'done' });

test('the card: food against the target, the usual meals for now, the week and the habits', () => {
  const { store, link } = setup();
  store.setTarget({ baseKcal: 2500, offsetKcal: 0, proteinPerKg: 1.6 });
  add(store, 'measurement', { date: '2026-11-28', kind: 'weight', value: 75, source: 'manual' });
  add(store, 'meal', meal('2026-11-30', 'Müsli', 400, 'breakfast'));
  add(store, 'meal', meal('2026-11-27', 'Linsensuppe', 550));
  add(store, 'meal', meal('2026-11-26', 'linsensuppe', 550));
  const run = add(store, 'sport', { name: 'Laufen', icon: '🏃', position: 1 });
  add(store, 'session', { date: '2026-11-30', time: '07:00', sport_id: run, minutes: 40 });
  add(store, 'session', { date: '2026-11-29', time: '07:00', sport_id: run, minutes: 60 }); // last week
  const water = add(store, 'habit', { name: 'Wasser', icon: '💧', position: 1 });
  add(store, 'tick', { habit_id: water, date: '2026-11-29' });
  add(store, 'tick', { habit_id: water, date: '2026-11-28' });

  const card = link.card();
  assert.equal(card.date, '2026-11-30');
  assert.deepEqual(card.food.target, { low: 2250, high: 2630, protein: 120, garmin: null });
  assert.equal(card.food.kcal, 400);
  assert.equal(card.food.state, 'under');
  assert.equal(card.food.slot, 'lunch');
  assert.deepEqual(card.food.usual, ['Linsensuppe']);
  assert.deepEqual(card.training.week, { count: 1, minutes: 40 });
  assert.equal(card.training.today[0].sport, 'Laufen');
  assert.deepEqual(card.habits, [{ id: water, name: 'Wasser', icon: '💧', done: false, streak: 2 }]);
  assert.deepEqual(card.weight, { value: 75, date: '2026-11-28' });
  assert.equal(card.weigh_in, false);
});

test('a meal from Start: a known one takes the library numbers without asking Claude', async () => {
  const { store, link, asked } = setup();
  add(store, 'meal', meal('2026-11-27', 'Linsensuppe mit Brot', 550));
  const card = await link.logMeal({ text: 'linsensuppe mit brot.' });
  assert.equal(asked.length, 0);
  assert.equal(card.food.kcal, 550);
  const [m] = store.puls.mealsOn('2026-11-30');
  assert.equal(m.estimate, 'done');
  assert.equal(m.slot, 'lunch');
  assert.equal(m.time, '12:40');
});

test('a new meal is estimated; without an answer in time it stays pending', async () => {
  const quick = setup();
  const card = await quick.link.logMeal({ text: 'Pho mit Rind' });
  assert.deepEqual(quick.asked, [{ text: 'Pho mit Rind', slot: 'lunch', foods: [] }]);
  assert.equal(card.food.kcal, 500);
  assert.equal(quick.store.puls.mealsOn('2026-11-30')[0].estimate, 'done');

  const failing = setup({ estimate: async () => { throw Object.assign(new Error('down'), { code: 'ai_failed' }); } });
  const warn = console.warn;
  console.warn = () => {};
  try {
    const after = await failing.link.logMeal({ text: 'Pho mit Rind' });
    assert.equal(after.food.pending, 1);
    assert.equal(failing.store.puls.mealsOn('2026-11-30')[0].estimate, 'pending');
  } finally {
    console.warn = warn;
  }

  const off = setup({ aiOn: false });
  await off.link.logMeal({ text: 'Pho' });
  assert.equal(off.asked.length, 0);
  await assert.rejects(off.link.logMeal({ text: '  ' }), { code: 'bad_text' });
});

test('a meal from Start made of your foods takes their numbers, without asking Claude', async () => {
  const { store, link, asked } = setup();
  add(store, 'food', { name: 'Brötchen', kcal: 140, protein: 5 });
  add(store, 'food', { name: 'Gouda', kcal: 110, protein: 7 });
  const card = await link.logMeal({ text: '2 Brötchen, Gouda' });
  assert.equal(asked.length, 0);
  assert.equal(card.food.kcal, 390);
  const [m] = store.puls.mealsOn('2026-11-30');
  assert.equal(m.estimate, 'foods');
  assert.equal(m.protein, 17);
  assert.deepEqual(m.items.map((it) => it.name), ['2 Brötchen', 'Gouda']);
});

test('Claude gets your values for the parts you have, and its new parts become your foods', async () => {
  const items = [{ name: '2 Brötchen', kcal: 280, protein: 10 }, { name: 'Nutella', kcal: 100, protein: 1 }, { name: '2 Kakao', kcal: 360, protein: 16 }];
  const { store, link, asked } = setup({ estimate: async () => ({ kcal: 740, protein: 27, quality: 'poor', quality_note: 'viel Zucker', items }) });
  add(store, 'food', { name: 'Brötchen', kcal: 140, protein: 5 });
  add(store, 'food', { name: 'Nutella', kcal: 100, protein: 1, deleted_at: at });
  await link.logMeal({ text: '2 Brötchen mit Nutella, 2 Kakao' });
  assert.deepEqual(asked[0].foods.map((f) => [f.name, f.kcal, f.protein]), [['Brötchen (1 Portion)', 140, 5]]);
  // Brötchen was there, Nutella you deleted stays deleted, Kakao is new (one cup)
  assert.deepEqual(store.puls.live('food').map((f) => [f.name, f.kcal, f.protein]).sort(), [['Brötchen', 140, 5], ['Kakao', 180, 8]]);
});

test('habits tick and untick; the weight replaces the same day', () => {
  const { store, link } = setup();
  const water = add(store, 'habit', { name: 'Wasser', icon: '💧', position: 1 });
  assert.equal(link.tickHabit({ habit_id: water, done: true }).habits[0].done, true);
  assert.equal(link.tickHabit({ habit_id: water, done: true }).habits[0].done, true); // twice: still one
  assert.equal(store.puls.live('tick', '1').length, 1);
  assert.equal(link.tickHabit({ habit_id: water, done: false }).habits[0].done, false);
  assert.throws(() => link.tickHabit({ habit_id: randomUUID(), done: true }), { code: 'bad_habit' });

  assert.equal(link.card().weigh_in, true);
  link.logWeight({ value: 75.44 });
  const card = link.logWeight({ value: 75.1 });
  assert.deepEqual(card.weight, { value: 75.1, date: '2026-11-30' });
  assert.equal(card.weigh_in, false);
  assert.equal(store.puls.live('measurement', '1').length, 1);
  assert.throws(() => link.logWeight({ value: '75' }), { code: 'bad_weight' });
  assert.throws(() => link.logWeight({ value: 900 }), { code: 'bad_weight' });
});
