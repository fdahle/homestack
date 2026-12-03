// Sample data for trying Puls on this computer: `node try.mjs puls --sample` fills a separate
// data folder (data-sample/) with it, never your real data and never on the server. Dates are
// relative to today: eight weeks of training (with gym numbers going up; runs and rides from
// Garmin), two weeks of meals, weights every few days and the waist every two weeks, three habits
// with streaks, and three weeks of Garmin's daily values (so the target follows what you burn).
// Today has breakfast, lunch and a run, logged by hand and from Garmin too (to show merging the two).
// It goes in through the same sync the devices use, so it's checked like everything else.
// Only fills an empty database; `node try.mjs puls --sample --fresh` starts it over.

import { randomUUID } from 'node:crypto';
import { localDate, openDatabase } from '../server/db.js';
import { createAuth } from '../server/kit/auth.js';

const store = openDatabase();
await createAuth({ users: store.users, cookie: 'puls_session' }).ensureAdmin();
if (store.db.prepare('SELECT COUNT(*) AS n FROM meals').get().n + store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n) {
  console.log('Sample data is there already (--fresh starts it over)');
  process.exit(0);
}
store.setTarget({ goal: 'hold', offsetKcal: 0, baseKcal: 2500, proteinPerKg: 1.6 });

// --- helpers ---

// The same "random" every time, so the sample looks the same on every run
let seed = 7;
const random = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const between = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));

const dateOf = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};
const day = (n) => localDate(dateOf(n));
const weekday = (n) => dateOf(n).getDay(); // 0 Sunday … 6 Saturday
const stamp = (date, time = '12:00') => new Date(`${date}T${time}:00`).toISOString();

const changes = [];
function put(kind, fields, at = new Date().toISOString()) {
  const id = randomUUID();
  changes.push({ kind, id, base_seq: 0, patch: { created_at: at, updated_at: at, ...fields } });
  return id;
}

// --- sports and sessions ---

const run = put('sport', { name: 'Laufen', icon: '🏃', position: 1 });
const gym = put('sport', { name: 'Gym', icon: '🏋️', position: 2 });
const bike = put('sport', { name: 'Radfahren', icon: '🚴', position: 3 });
const boulder = put('sport', { name: 'Bouldern', icon: '🧗', position: 4 });

function session(n, sport, time, fields) {
  const date = day(n);
  put('session', { date, time, sport_id: sport, note: '', sets: [], source: 'manual', ...fields }, stamp(date, time));
}

// A session as Garmin's sync writes it: its activity id, heart rate and kcal, no effort yet
let activityId = 21_000_000_000;
const fromGarmin = (minutes, extra = {}) => ({ source: 'garmin', garmin_id: String(activityId++), avg_hr: between(135, 160), kcal: Math.round(minutes * between(9, 12)), effort: null, ...extra });

// Gym: the weights go up a little each time
let squat = 70;
let bench = 55;
let row = 40;
let gymCount = 0;
function gymSets() {
  gymCount++;
  const sets = (exercise, reps, weight, n = 3) => Array.from({ length: n }, () => ({ exercise, reps, weight }));
  const out = [...sets('Kniebeugen', 5, squat), ...sets('Bankdrücken', 8, bench), ...sets('Rudern', 10, row)];
  if (gymCount % 2 === 0) out.push(...[7, 6, 5].map((reps) => ({ exercise: 'Klimmzüge', reps, weight: null })));
  squat += 2.5;
  bench += 1.25;
  row += 1.25;
  return out;
}

const RUN_NOTES = ['', '', 'Locker an der Elbe', 'Intervalle 6 × 800 m', 'Mit Anna, schön ruhig', 'Windig, Beine schwer', ''];

for (let n = -55; n <= -1; n++) {
  const wd = weekday(n);
  if (random() < 0.15) continue; // a rest day now and then
  if (wd === 1) {
    session(n, gym, '18:30', { minutes: between(55, 70), effort: between(3, 4), sets: gymSets() });
  } else if (wd === 3) {
    const minutes = between(35, 50);
    session(n, run, '07:15', { minutes, distance_m: Math.round((minutes / 5.7) * 1000), note: pick(RUN_NOTES), ...fromGarmin(minutes, random() < 0.6 ? { effort: between(2, 4) } : {}) });
  } else if (wd === 5) {
    if (Math.floor(-n / 7) % 2) session(n, boulder, '19:00', { minutes: 90, effort: 3, note: pick(['', 'Neuer Überhang, zwei Routen geschafft', '']) });
    else session(n, gym, '18:00', { minutes: between(50, 65), effort: 3, sets: gymSets() });
  } else if (wd === 6) {
    if (random() < 0.4) {
      const minutes = between(90, 150);
      session(n, bike, '10:00', { minutes, distance_m: between(40, 75) * 1000, ...fromGarmin(minutes) });
    }
    else {
      const minutes = between(70, 100);
      session(n, run, '09:30', { minutes, distance_m: Math.round((minutes / 6.1) * 1000), note: 'Langer Lauf', ...fromGarmin(minutes, { effort: between(3, 4) }) });
    }
  }
}
session(0, run, '07:10', { minutes: 40, effort: 2, note: 'Locker vor der Arbeit' });
// The same run from Garmin, a little later: "Doppelt?" on the session page
session(0, run, '07:12', { minutes: 41, distance_m: 7120, note: 'Hamburg Laufen', ...fromGarmin(41) });

// --- meals ---

// [text, kcal, protein, quality, note]
const MENU = {
  breakfast: [
    ['Haferflocken mit Banane und Milch', 420, 16, 'good', 'Ballaststoffe und etwas Eiweiß, gut für den Start'],
    ['Haferflocken mit Banane und Milch', 420, 16, 'good', 'Ballaststoffe und etwas Eiweiß, gut für den Start'],
    ['2 Brötchen mit Käse, Kaffee mit Milch', 560, 24, 'ok', 'Viel Weißmehl, wenig Gemüse'],
    ['Skyr mit Beeren und Müsli', 380, 30, 'good', 'Viel Eiweiß, wenig Zucker'],
  ],
  lunch: [
    ['Kantine: Hähnchen mit Reis und Salat', 680, 45, 'good', 'Mageres Eiweiß und Gemüse'],
    ['Spaghetti Bolognese', 750, 35, 'ok', 'Sättigend, aber wenig Gemüse'],
    ['Linsensuppe mit Brot', 550, 25, 'good', 'Hülsenfrüchte: Eiweiß und Ballaststoffe'],
    ['Döner', 800, 35, 'poor', 'Viel Fett und Weißbrot'],
  ],
  dinner: [
    ['Lachs mit Kartoffeln und Brokkoli', 650, 40, 'good', 'Gute Fette, Gemüse, Eiweiß'],
    ['Gemüsecurry mit Reis', 700, 18, 'good', 'Viel Gemüse, eher wenig Eiweiß'],
    ['Brot mit Käse und Tomaten', 600, 25, 'ok', 'Okay, etwas mehr Gemüse wäre gut'],
    ['Pizza Margherita', 900, 35, 'poor', 'Viel Weißmehl und Käse'],
    ['Burger mit Pommes', 1100, 40, 'poor', 'Frittiert, viel Fett'],
  ],
  snack: [
    ['Apfel', 80, 0, 'good', 'Obst, wenig Kalorien'],
    ['Proteinriegel', 200, 20, 'ok', 'Viel Eiweiß, aber stark verarbeitet'],
    ['2 Stück Schokolade', 110, 1, 'poor', 'Zucker und Fett'],
    ['Cappuccino', 110, 6, 'ok', ''],
    ['Handvoll Nüsse', 200, 6, 'good', 'Gute Fette'],
  ],
};
const TIMES = { breakfast: '07:45', lunch: '12:30', dinner: '19:15', snack: '16:00' };

function meal(n, slot, [text, kcal, protein, quality, note], time = TIMES[slot]) {
  const date = day(n);
  put('meal', { date, time, slot, text, kcal, protein, quality, quality_note: note, items: [], estimate: 'done' }, stamp(date, time));
}

for (let n = -13; n <= -1; n++) {
  meal(n, 'breakfast', pick(MENU.breakfast));
  meal(n, 'lunch', pick(MENU.lunch));
  meal(n, 'dinner', pick(MENU.dinner));
  if (random() < 0.7) meal(n, 'snack', pick(MENU.snack));
  if (random() < 0.3) meal(n, 'snack', pick(MENU.snack), '21:00');
}
meal(0, 'breakfast', MENU.breakfast[0]);
meal(0, 'lunch', MENU.lunch[0]);
// One you corrected by hand
{
  const date = day(-1);
  put('meal', {
    date, time: '22:00', slot: 'snack', text: 'Ein Bier', kcal: 210, protein: 2, quality: 'poor', quality_note: '', items: [], estimate: 'manual',
  }, stamp(date, '22:00'));
}

// --- your foods: what Claude's parts and your own numbers taught Puls (one portion each), and a
// few from a package's label (per 100 g / ml, some with a portion size and a brand) ---

for (const [name, kcal, protein, quality] of [
  ['Vollkornbrot', 110, 4, 'good'], ['Gouda', 110, 7, 'ok'], ['Butter', 70, 0, 'ok'], ['Ei', 80, 7, 'good'],
  ['Haferflocken', 190, 7, 'good'], ['Banane', 100, 1, 'good'], ['Joghurt', 90, 5, 'good'], ['Kaffee mit Milch', 30, 2, 'good'],
  ['Apfel', 80, 0, 'good'], ['Cappuccino', 110, 6, 'ok'], ['Proteinriegel', 200, 20, 'ok'], ['Ein Bier', 210, 2, 'poor'],
]) put('food', { name, kcal, protein, quality });
const label = (kcal, protein, fat, sat_fat, carbs, sugar, fiber, salt) => ({ kcal, protein, fat, sat_fat, carbs, sugar, fiber, salt });
put('food', { name: 'Brötchen', basis: '100', unit: 'g', portion_name: 'Stück', portion_amount: 60, quality: 'ok', ...label(250, 8.5, 1.5, 0.3, 50, 2.5, 2.5, 1.2) });
put('food', { name: 'Magerquark', basis: '100', unit: 'g', quality: 'good', ...label(67, 12, 0.2, 0.1, 4, 4, 0, 0.1) });
put('food', { name: 'Milch', basis: '100', unit: 'ml', portion_name: 'Glas', portion_amount: 250, quality: 'good', ...label(64, 3.4, 3.5, 2.3, 4.8, 4.8, 0, 0.1) });
put('food', { name: 'Club Sandwich', brand: 'AH to go', basis: '100', unit: 'g', portion_name: 'Stück', portion_amount: 180, quality: 'ok', ...label(240, 11, 11, 3, 23, 3, 2, 1.3) });

// --- weight: every few days, slowly down, with the usual ups and downs ---

for (let n = -55, kg = 76.6; n <= -1; n += between(2, 3)) {
  kg -= 0.03;
  const date = day(n);
  put('measurement', { date, kind: 'weight', value: Math.round((kg + (random() - 0.5) * 0.8) * 10) / 10, source: 'manual' }, stamp(date, '07:00'));
}
// The waist once a fortnight (the Körper page), a little less each time
for (const [n, cm] of [[-54, 86.5], [-40, 86], [-26, 85.5], [-12, 85.5]]) put('measurement', { date: day(n), kind: 'waist', value: cm, source: 'manual' }, stamp(day(n), '07:05'));

// --- habits ---

const water = put('habit', { name: '2 l Wasser', icon: '💧', position: 1 });
const stretch = put('habit', { name: 'Dehnen', icon: '🧘', position: 2 });
const vitamin = put('habit', { name: 'Vitamin D', icon: '💊', position: 3 });
for (let n = -30; n <= -1; n++) {
  const date = day(n);
  const tick = (habit) => put('tick', { habit_id: habit, date }, stamp(date, '21:00'));
  if (n >= -6 || random() < 0.75) tick(water);
  if (random() < 0.4) tick(stretch);
  if (n >= -12) tick(vitamin);
}
put('tick', { habit_id: vitamin, date: day(0) }, stamp(day(0), '08:00'));

// --- Garmin's days (written directly, like the sync does: devices only read them) ---

const nowHere = new Date();
for (let n = -20; n <= 0; n++) {
  const date = day(n);
  const today = n === 0;
  // Today's values are still growing: what the watch had at its last sync, an hour ago
  const share = today ? Math.max(0.2, (nowHere.getHours() - 1) / 24) : 1;
  store.puls.putDay(date, {
    steps: Math.round(between(5000, 14000) * share),
    active_kcal: Math.round(between(250, 900) * share),
    resting_kcal: Math.round(between(1990, 2080) * share),
    sleep_min: between(380, 480),
    sleep_score: between(62, 90),
    hrv: between(36, 55),
    hrv_status: random() < 0.85 ? 'BALANCED' : 'UNBALANCED',
    rhr: between(49, 54),
    bb_high: between(55, 95),
    bb_low: between(10, 30),
    stress: between(20, 40),
    as_of: today ? new Date(nowHere.getTime() - 3_600_000).toISOString() : null,
  });
}

// --- in ---

let rejected = 0;
for (let i = 0; i < changes.length; i += 400) {
  const answer = store.puls.sync({ since: 0, changes: changes.slice(i, i + 400) });
  for (const r of answer.rejected) console.warn(`  not taken: ${r.kind} ${r.id} (${r.error})`);
  rejected += answer.rejected.length;
}
const count = (kind) => changes.filter((c) => c.kind === kind).length;
console.log(`Sample data: ${count('session')} sessions, ${count('meal')} meals, ${count('measurement')} measurements, ${count('tick')} habit ticks${rejected ? ` (${rejected} not taken)` : ''}`);
store.db.close();
