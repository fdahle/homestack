import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from './db.js';
import { estimateMeal, EstimateError, scanLabel, scanMeal, toPatch } from './estimate.js';
import { cleanMealPatch, cleanSessionPatch, createPulsStore, isRealDate } from './puls.js';
import { createWeeklySummary } from './summary.js';
import { createNudges, isValidPushEndpoint } from './nudges.js';

function setup() {
  const store = openDatabase(':memory:');
  store.users.createUser({ username: 'me', displayName: 'Me', passwordHash: 'x' });
  return { store };
}

const at = '2026-11-30T10:00:00.000Z';
const change = (kind, id, fields = {}) => ({ kind, id, patch: { created_at: at, updated_at: at, ...fields } });

test('a meal written offline arrives, and its estimate follows as a second change', () => {
  const { store } = setup();
  const id = randomUUID();
  let r = store.puls.sync({ since: 0, changes: [change('meal', id, { date: '2026-11-30', time: '08:15', slot: 'breakfast', text: '2 Brötchen mit Käse' })] });
  assert.deepEqual(r.rejected, []);
  assert.equal(r.items.meal[0].estimate, 'pending');
  assert.equal(r.items.meal[0].kcal, null);
  assert.deepEqual(r.items.meal[0].items, []);

  r = store.puls.sync({ since: r.seq, changes: [{ kind: 'meal', id, base_seq: r.seq, patch: { kcal: 520, protein: 22, quality: 'ok', quality_note: 'viel Weißmehl', items: [{ name: 'Brötchen', kcal: 300, protein: 10 }], estimate: 'done' } }] });
  const meal = r.items.meal[0];
  assert.equal(meal.kcal, 520);
  assert.equal(meal.quality, 'ok');
  assert.equal(meal.text, '2 Brötchen mit Käse');
  assert.deepEqual(meal.items, [{ name: 'Brötchen', kcal: 300, protein: 10 }]);
  assert.equal(store.puls.mealsOn('2026-11-30').length, 1);
});

test('foods sync; a name is needed, the numbers are whole; a meal can be made of them', () => {
  const { store } = setup();
  let r = store.puls.sync({ since: 0, changes: [change('food', randomUUID(), { name: 'Brötchen', kcal: 140, protein: 5 })] });
  assert.deepEqual(r.rejected, []);
  assert.deepEqual([r.items.food[0].name, r.items.food[0].kcal, r.items.food[0].protein], ['Brötchen', 140, 5]);
  r = store.puls.sync({ since: r.seq, changes: [change('food', randomUUID(), { name: '  ' }), change('food', randomUUID(), { name: 'Ei', kcal: 1.5 })] });
  assert.deepEqual(r.rejected.map((x) => x.error), ['bad_name', 'bad_kcal']);
  assert.deepEqual(store.puls.foodNames(), ['Brötchen']);
  r = store.puls.sync({ since: r.seq, changes: [change('meal', randomUUID(), { date: '2026-11-30', text: '2 Brötchen', kcal: 280, protein: 10, estimate: 'foods' })] });
  assert.deepEqual(r.rejected, []);
});

test('what the server refuses comes back as rejected, with its own version', () => {
  const { store } = setup();
  const id = randomUUID();
  const r = store.puls.sync({ since: 0, changes: [
    change('meal', id, { date: '2026-02-31', text: 'x' }),
    change('meal', randomUUID(), { slot: 'brunch' }),
    change('session', randomUUID(), { effort: 7 }),
    change('nope', randomUUID(), {}),
  ] });
  assert.deepEqual(r.rejected.map((x) => x.error), ['bad_date', 'bad_slot', 'bad_effort', 'bad_kind']);
  assert.deepEqual(r.current.meal[0], { id, seq: 0, purged: true });
});

test('sessions keep their sets, ticks their habit and day', () => {
  const { store } = setup();
  const sport = randomUUID();
  const habit = randomUUID();
  const r = store.puls.sync({ since: 0, changes: [
    change('sport', sport, { name: '  Gym ', icon: '🏋️', position: 1 }),
    change('session', randomUUID(), { date: '2026-11-30', sport_id: sport, minutes: 60, effort: 4, sets: [{ exercise: 'Bankdrücken', reps: 8, weight: 70.25 }] }),
    change('habit', habit, { name: 'Dehnen', position: 1 }),
    change('tick', randomUUID(), { habit_id: habit, date: '2026-11-30' }),
    change('measurement', randomUUID(), { date: '2026-11-30', kind: 'weight', value: 74.35 }),
  ] });
  assert.deepEqual(r.rejected, []);
  assert.equal(r.items.sport[0].name, 'Gym');
  assert.deepEqual(r.items.session[0].sets, [{ exercise: 'Bankdrücken', reps: 8, weight: 70.25 }]);
  assert.equal(r.items.tick[0].habit_id, habit);
  assert.equal(r.items.measurement[0].value, 74.4);
});

test('the trash empties after its days: only the id is left', () => {
  const { store } = setup();
  const id = randomUUID();
  const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
  store.puls.sync({ since: 0, changes: [change('meal', id, { date: '2026-11-30', text: 'Pizza', deleted_at: old })] });
  store.puls.emptyOldTrash(7);
  const r = store.puls.sync({ since: 0 });
  assert.deepEqual(r.items.meal, [{ id, seq: r.items.meal[0].seq, purged: true }]);
});

test('checks: dates, numbers, the garmin id', () => {
  assert.equal(isRealDate('2026-11-30'), true);
  assert.equal(isRealDate('2026-02-29'), false);
  assert.throws(() => cleanMealPatch({ kcal: -5 }), /bad_kcal/);
  assert.throws(() => cleanMealPatch({ kcal: 12.5 }), /bad_kcal/);
  assert.deepEqual(cleanMealPatch({ quality: null, time: null }), { quality: null, time: null });
  assert.throws(() => cleanSessionPatch({ garmin_id: 'abc' }), /bad_garmin_id/);
  assert.equal(cleanSessionPatch({ garmin_id: 25246456144 }).garmin_id, '25246456144');
});

test('the target: defaults, changes, limits', () => {
  const { store } = setup();
  assert.deepEqual(store.target(), { goal: 'hold', offsetKcal: 0, baseKcal: 2200, proteinPerKg: 1.6, streakSessionsPerWeek: 2 });
  assert.deepEqual(store.setTarget({ goal: 'lose', offsetKcal: -300, streakSessionsPerWeek: 3 }), { goal: 'lose', offsetKcal: -300, baseKcal: 2200, proteinPerKg: 1.6, streakSessionsPerWeek: 3 });
  assert.throws(() => store.setTarget({ goal: 'bulk' }), /bad_goal/);
  assert.throws(() => store.setTarget({ baseKcal: 200 }), /bad_baseKcal/);
  assert.throws(() => store.setTarget({ streakSessionsPerWeek: 0 }), /bad_streakSessionsPerWeek/);
  assert.throws(() => store.setTarget({ other: 1 }), /bad_target/);
});

// --- estimates, with a stand-in for the Anthropic client ---

const fakeClient = (response) => ({ beta: { messages: { parse: async (params) => ({ params, ...response }) } } });

test('an estimate becomes a meal patch: rounded and in range', async () => {
  const patch = await estimateMeal({ text: '2 Brötchen mit Käse', slot: 'breakfast' }, {
    client: fakeClient({ stop_reason: 'end_turn', parsed_output: {
      kcal: 523.4, protein: 21.6, fat: 18.04, sat_fat: 9.96, carbs: 61.26, sugar: 4, fiber: 3.3, salt: 2.05, quality: 'ok', quality_note: ' viel Weißmehl ',
      items: [{ name: '2 Brötchen', kcal: 300.4, protein: 9.6, fat: 2, sat_fat: 0.4, carbs: 58.2, sugar: 2, fiber: 3, salt: 1.2, quality: 'ok' }],
    } }),
  });
  assert.deepEqual(patch, {
    kcal: 520, protein: 22, fat: 18, sat_fat: 10, carbs: 61.3, sugar: 4, fiber: 3.3, salt: 2.1, quality: 'ok', quality_note: 'viel Weißmehl',
    items: [{ name: '2 Brötchen', kcal: 300, protein: 10, fat: 2, sat_fat: 0.4, carbs: 58.2, sugar: 2, fiber: 3, salt: 1.2, quality: 'ok' }],
  });
  assert.deepEqual(toPatch({ kcal: -40, protein: 1e9, quality: 'good', quality_note: '', items: [] }).kcal, 0);
});

test('an estimate that does not work says why', async () => {
  await assert.rejects(estimateMeal({ text: 'x' }, { client: fakeClient({ stop_reason: 'refusal', parsed_output: null }) }), (e) => e instanceof EstimateError && e.code === 'ai_declined');
  await assert.rejects(estimateMeal({ text: 'x' }, { client: fakeClient({ stop_reason: 'max_tokens', parsed_output: null }) }), (e) => e.code === 'ai_failed');
  await assert.rejects(estimateMeal({ text: '  ' }, { client: fakeClient({}) }), (e) => e.code === 'bad_text');
});

test('your own values for parts of the meal go to Claude with it', async () => {
  let sent = null;
  const client = { beta: { messages: { parse: async (req) => { sent = req; return { stop_reason: 'end_turn', parsed_output: { kcal: 300, protein: 12, quality: 'ok', quality_note: '', items: [] } }; } } } };
  await estimateMeal({ text: '2 Brötchen mit Nutella', slot: 'breakfast', foods: [{ name: 'Brötchen', kcal: 140, protein: 5 }, { name: 'Tee', kcal: 0, protein: null }] }, { client });
  assert.equal(sent.messages[0].content, 'Frühstück: 2 Brötchen mit Nutella\n\nMeine Werte: Brötchen: 140 kcal, 5 g Protein; Tee: 0 kcal');
  await estimateMeal({ text: 'Pho', slot: 'lunch' }, { client });
  assert.equal(sent.messages[0].content, 'Mittagessen: Pho');
});

test('a database from before brands and labels gets the new columns, its foods and meals stay', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  const stamps = 'created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, purged INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL';
  db.exec(`CREATE TABLE foods (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', kcal INTEGER, protein INTEGER, ${stamps})`);
  db.exec(`CREATE TABLE meals (id TEXT PRIMARY KEY, date TEXT NOT NULL DEFAULT '', time TEXT, slot TEXT NOT NULL DEFAULT 'snack', text TEXT NOT NULL DEFAULT '', kcal INTEGER, protein INTEGER, quality TEXT, quality_note TEXT NOT NULL DEFAULT '', items TEXT NOT NULL DEFAULT '[]', estimate TEXT NOT NULL DEFAULT 'pending', ${stamps})`);
  const id = randomUUID();
  db.prepare('INSERT INTO foods (id, name, kcal, protein, created_at, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?, 1)').run(id, 'Brötchen', 140, 5, at, at);
  const puls = createPulsStore(db);
  const [food] = puls.live('food');
  assert.deepEqual([food.name, food.kcal, food.brand, food.basis, food.unit, food.portion_amount, food.fat], ['Brötchen', 140, '', 'portion', 'g', null, null]);
  const r = puls.sync({ since: 0, changes: [{ kind: 'food', id, base_seq: 0, patch: { brand: 'AH to go', basis: '100', unit: 'ml', portion_name: 'Flasche', portion_amount: 500, protein: 3.4, salt: 0.1, quality: 'good', updated_at: at } }] });
  assert.deepEqual(r.rejected, []);
  // Running it again changes nothing
  createPulsStore(db);
  assert.equal(puls.live('food')[0].portion_amount, 500);
});

test('food checks: basis, unit, a portion size above 0, grams to one decimal', () => {
  const { store } = setup();
  const bad = (fields) => store.puls.sync({ since: 0, changes: [change('food', randomUUID(), { name: 'X', ...fields })] }).rejected.map((x) => x.error);
  assert.deepEqual(bad({ basis: 'kg' }), ['bad_basis']);
  assert.deepEqual(bad({ unit: 'oz' }), ['bad_unit']);
  assert.deepEqual(bad({ portion_amount: 0 }), ['bad_portion_amount']);
  assert.deepEqual(bad({ fat: -1 }), ['bad_fat']);
  assert.deepEqual(bad({ quality: 'great' }), ['bad_quality']);
  const r = store.puls.sync({ since: 0, changes: [change('food', randomUUID(), { name: 'Quark', basis: '100', protein: 11.27, sugar: 4.04 })] });
  assert.deepEqual([r.items.food[0].protein, r.items.food[0].sugar], [11.3, 4]);
});

test('photo scans: label scan produces a clean food patch, meal scan produces text + estimate', async () => {
  const label = await scanLabel({ data: 'QUJD', mediaType: 'image/jpeg' }, {
    client: fakeClient({
      stop_reason: 'end_turn',
      parsed_output: {
        name: 'Magerquark', brand: 'Milbona', basis: '100', unit: 'g', portion_name: 'Becher', portion_amount: 250,
        kcal: 67.4, protein: 12.16, fat: 0.2, sat_fat: 0.1, carbs: 4, sugar: 4, fiber: 0, salt: 0.1, quality: 'good',
      },
    }),
  });
  assert.deepEqual(label, {
    name: 'Magerquark', brand: 'Milbona', basis: '100', unit: 'g', portion_name: 'Becher', portion_amount: 250,
    kcal: 67, protein: 12.2, fat: 0.2, sat_fat: 0.1, carbs: 4, sugar: 4, fiber: 0, salt: 0.1, quality: 'good',
  });
  await assert.rejects(scanLabel({ data: 'not-base64!', mediaType: 'image/jpeg' }, { client: fakeClient({}) }), (e) => e.code === 'bad_image');
  await assert.rejects(scanLabel({ data: 'QUJD', mediaType: 'image/svg+xml' }, { client: fakeClient({}) }), (e) => e.code === 'bad_image');

  const scanned = await scanMeal({ data: 'QUJD', mediaType: 'image/jpeg', slot: 'dinner' }, {
    client: fakeClient({
      stop_reason: 'end_turn',
      parsed_output: {
        text: 'Lachs mit Reis und Brokkoli', kcal: 642, protein: 42, fat: 20, sat_fat: 4, carbs: 65, sugar: 3, fiber: 6, salt: 1.5,
        quality: 'good', quality_note: 'viel Protein und Gemüse', items: [{ name: 'Lachs', kcal: 320, protein: 32, fat: 18, sat_fat: 3.5, carbs: 0, sugar: 0, fiber: 0, salt: 0.3, quality: 'good' }],
      },
    }),
  });
  assert.equal(scanned.text, 'Lachs mit Reis und Brokkoli');
  assert.equal(scanned.kcal, 640);
  assert.equal(scanned.protein, 42);
});

test('weekly AI summary caches per ISO week and surfaces on Start', async () => {
  const { store } = setup();
  const sport = randomUUID();
  store.puls.sync({ since: 0, changes: [
    change('sport', sport, { name: 'Laufen', icon: '🏃', position: 1 }),
    change('session', randomUUID(), { date: '2026-12-02', sport_id: sport, minutes: 45, effort: 4 }),
  ] });
  let calls = 0;
  const client = {
    beta: {
      messages: {
        parse: async () => {
          calls++;
          return { stop_reason: 'end_turn', parsed_output: { text: 'Gute Trainingswoche mit solidem Lauf.', one_line: 'Solider Lauf diese Woche.' } };
        },
      },
    },
  };
  // Sunday 6 Dec 2026, 20:00 (same ISO week starting Monday 2026-11-30)
  const summary = createWeeklySummary({ store, client, now: () => new Date(2026, 11, 6, 20, 0) });
  assert.equal(summary.get('2026-12-03'), null);
  const first = await summary.generate('2026-12-03');
  assert.equal(first.week, '2026-11-30');
  assert.equal(first.text, 'Gute Trainingswoche mit solidem Lauf.');
  assert.equal(calls, 1);
  // Cached on second call unless force: true
  await summary.generate('2026-12-02');
  assert.equal(calls, 1);
  await summary.generate('2026-12-02', { force: true });
  assert.equal(calls, 2);
  assert.deepEqual(summary.forStart(), { week: '2026-11-30', kw: 49, text: 'Solider Lauf diese Woche.', path: '/week?w=2026-11-30' });
});

test('Web Push nudges: endpoint validation, schedule rules, and max 2 per day cap', async () => {
  const { store } = setup();
  assert.equal(isValidPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true);
  assert.equal(isValidPushEndpoint('https://web.push.apple.com/xyz'), true);
  assert.equal(isValidPushEndpoint('http://127.0.0.1/push'), false);
  assert.equal(isValidPushEndpoint('https://evil.example.com/push'), false);

  store.push.save({ endpoint: 'https://fcm.googleapis.com/fcm/send/1', p256dh: 'k', auth: 'a' });
  store.setNudges({ noTrainingDays: 4, dinnerHour: 19, weighInDay: 1, habitsHour: 19 });
  const sport = randomUUID();
  const habit = randomUUID();
  store.puls.sync({ since: 0, changes: [
    change('sport', sport, { name: 'Laufen', position: 1 }),
    change('session', randomUUID(), { date: '2026-11-25', sport_id: sport, minutes: 30 }), // 5 days before Nov 30
    change('meal', randomUUID(), { date: '2026-11-30', slot: 'lunch', text: 'Salat', kcal: 400 }),
    change('habit', habit, { name: 'Dehnen', position: 1 }),
  ] });

  const sent = [];
  const nudges = createNudges(store, { sendPush: async (_sub, payload) => sent.push(JSON.parse(payload)) });
  // Monday morning 08:00: weigh-in day fires
  const monMorning = new Date(2026, 10, 30, 8, 0);
  await nudges.check(monMorning);
  assert.deepEqual(sent.map((m) => m.tag), ['weighin']);
  // Monday evening 19:30: noTraining + dinner + habits would all match, but capped at 2 total per day (1 left)
  const monEvening = new Date(2026, 10, 30, 19, 30);
  await nudges.check(monEvening);
  assert.equal(sent.length, 2);
  // Checking again on the same day sends nothing more
  await nudges.check(monEvening);
  assert.equal(sent.length, 2);
});
