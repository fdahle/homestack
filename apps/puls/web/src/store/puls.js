// Everything Puls keeps, offline first: the kit's engine (kit/offline.js) keeps it on the
// device and in step with the server; this file is what Puls does with it.
//
// A meal is saved at once, even offline. Then: a meal you logged before gets its numbers from
// your library (no need to ask), one made only of your foods gets them from those, a new one is
// sent to Claude (POST /api/estimate) as soon as there is a connection, and the answer is
// written into the meal like any other change. Claude's parts become your foods.

import { computed, ref, watch } from 'vue';
import { api, ApiError, errorText, showToast } from '../api.js';
import { t } from '../i18n.js';
import { createOffline } from '../kit/offline.js';
import { isoDate } from '../kit/util.js';
import { dayTarget, foodKey, foodsFromItems, foodsIn, fromFoods, fromLibrary, garminBurn, latestWeight, mealKey, mealLibrary, NUTRIENTS, onePart, slotFor, weightTrend } from '../lib/food.js';
import { bySessionTime, sessionDefaults, sportOrder, trainingStreak } from '../lib/training.js';
import { doneDates, lastWeighIn, streak } from '../lib/habits.js';
import { trendData } from '../lib/trends.js';

const off = createOffline({
  name: 'puls',
  kinds: { meal: 'meals', food: 'foods', sport: 'sports', session: 'sessions', measurement: 'measurements', habit: 'habits', tick: 'ticks', day: 'days' },
});

// What the pages read (reactive through off.state)
export const store = {
  get ready() { return off.state.ready; },
  get meals() { return off.state.items.meal; },
  get foods() { return off.state.items.food; },
  get measurements() { return off.state.items.measurement; },
  get sports() { return off.state.items.sport; },
  get sessions() { return off.state.items.session; },
  get habits() { return off.state.items.habit; },
  get days() { return off.state.items.day; },
  get ticks() { return off.state.items.tick; },
  get pending() { return off.state.pending; },
  get status() { return off.state.status; },
  get lastSync() { return off.state.lastSync; },
  get settings() { return off.state.settings || { trashDays: 7, ai: false, target: { goal: 'hold', offsetKcal: 0, baseKcal: 2200, proteinPerKg: 1.6, streakSessionsPerWeek: 2 }, garmin: null }; },
};

export const { sync, whenReady, loadSettings } = off;

// Today, kept current (the app may stay open past midnight)
export const today = ref(isoDate());
setInterval(() => (today.value = isoDate()), 60_000);

const now = () => new Date().toISOString();
const pad = (n) => String(n).padStart(2, '0');
export const nowTime = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function add(kind, map, fields) {
  const at = now();
  const item = { ...fields, id: crypto.randomUUID(), created_at: at, updated_at: at, deleted_at: null };
  map.set(item.id, { ...item, seq: 0 });
  const { id, ...patch } = item;
  off.queue(kind, map.get(id), patch);
  return map.get(id);
}

function update(kind, map, id, changes) {
  const item = map.get(id);
  if (!item) return;
  const patch = { ...changes, updated_at: now() };
  Object.assign(item, patch);
  off.queue(kind, item, patch);
}

// --- meals ---

export const liveMeals = computed(() => [...store.meals.values()].filter((m) => !m.deleted_at));
export const library = computed(() => mealLibrary(liveMeals.value));
const libraryByKey = computed(() => new Map(library.value.map((e) => [e.key, e])));

export const mealsOn = (date) => liveMeals.value.filter((m) => m.date === date)
  .sort((a, b) => (a.time || '').localeCompare(b.time || '') || a.created_at.localeCompare(b.created_at));

export const updateMeal = (id, changes) => update('meal', store.meals, id, changes);

// A new meal from what you typed (or a library entry). Known meals get their numbers at once.
export function addMeal(text, { date = today.value, time = date === today.value ? nowTime() : null, slot = null } = {}) {
  const clean = String(text).trim().slice(0, 1000);
  if (!clean) return null;
  const known = libraryByKey.value.get(mealKey(clean));
  const mine = known ? null : fromFoods(clean, liveFoods.value);
  const meal = add('meal', store.meals, {
    date, time, slot: slot || slotFor(time || '12:00'), text: clean,
    kcal: null, protein: null, quality: null, quality_note: '', items: [], estimate: 'pending',
    ...(known ? fromLibrary(known) : mine ? { ...mine, estimate: 'foods' } : {}),
  });
  if (!known && !mine) estimate(meal.id);
  return meal;
}

// A meal scanned from a photo: saved with Claude's text and numbers at once
export function addScannedMeal(scanned, { date = today.value, time = date === today.value ? nowTime() : null, slot = null } = {}) {
  const clean = String(scanned?.text || '').trim().slice(0, 1000);
  if (!clean) return null;
  const { text: _, ...numbers } = scanned;
  const meal = add('meal', store.meals, {
    date, time, slot: slot || slotFor(time || '12:00'), text: clean,
    kcal: null, protein: null, quality: null, quality_note: '', items: [],
    ...numbers, estimate: 'done',
  });
  learnFoods(numbers.items);
  return meal;
}
export function repeatMeals(meals, date = today.value) {
  for (const m of meals) {
    const nutrients = Object.fromEntries(NUTRIENTS.map((k) => [k, m[k] ?? null]));
    add('meal', store.meals, {
      date, time: m.time, slot: m.slot, text: m.text,
      ...nutrients, quality: m.quality, quality_note: m.quality_note, items: m.items,
      estimate: m.kcal == null ? 'pending' : m.estimate,
    });
  }
  showToast(t('meal.repeated', { n: meals.length }));
}

// Updating a meal's text: keeps manual numbers, otherwise checks the meal library before asking Claude
export function retextMeal(id, value) {
  const meal = store.meals.get(id);
  const text = String(value || '').trim().slice(0, 1000);
  if (!meal || !text || text === meal.text) return;
  if (meal.estimate === 'manual') return updateMeal(id, { text });
  const known = libraryByKey.value.get(mealKey(text));
  if (known) return updateMeal(id, { text, ...fromLibrary(known) });
  updateMeal(id, { text, estimate: 'pending' });
  estimate(id);
}

export function deleteMeal(id) {
  updateMeal(id, { deleted_at: now() });
  showToast(t('meal.deleted'), { label: t('undo'), run: () => updateMeal(id, { deleted_at: null }) });
}

// Numbers typed in by hand win over Claude's, and a meal that is one food teaches it
export function correctMeal(id, changes) {
  updateMeal(id, { ...changes, estimate: 'manual' });
  rememberFood(store.meals.get(id));
}

// --- your foods: one portion each (lib/food.js) ---

export const liveFoods = computed(() => [...store.foods.values()].filter((f) => !f.deleted_at && f.name)
  .sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' })));
// A food of yours by name (and brand, when given), deleted ones too
const sameFood = (name, brand) => [...store.foods.values()].find((f) => f.name && foodKey(f.name) === foodKey(name) && (brand === undefined || (f.brand || '') === brand));

export const updateFood = (id, changes) => update('food', store.foods, id, changes);

// A food by hand (one without a brand); the same name again changes that one (or brings a deleted one back)
export function addFood(name, kcal = null, protein = null) {
  const clean = String(name).trim().slice(0, 120);
  if (!clean) return null;
  const same = sameFood(clean, '');
  if (same) {
    updateFood(same.id, { kcal, protein, deleted_at: null });
    return same;
  }
  return add('food', store.foods, { name: clean, brand: '', basis: 'portion', unit: 'g', kcal, protein });
}

// A food scanned from a package label (updates the same name+brand if it exists, else creates it)
export function addScannedFood(scanned, fallbackName = 'Lebensmittel') {
  const clean = String(scanned?.name || '').trim().slice(0, 120) || fallbackName;
  const brand = String(scanned?.brand || '').trim().slice(0, 80);
  const fields = { ...scanned, name: clean, brand };
  const same = sameFood(clean, brand);
  if (same) {
    updateFood(same.id, { ...fields, deleted_at: null });
    return same;
  }
  return add('food', store.foods, fields);
}

export function deleteFood(id) {
  updateFood(id, { deleted_at: now() });
  showToast(t('food.deleted'), { label: t('undo'), run: () => updateFood(id, { deleted_at: null }) });
}

// Claude's parts you don't have as foods yet (one you deleted stays deleted)
function learnFoods(items) {
  for (const f of foodsFromItems(items)) if (!sameFood(f.name)) add('food', store.foods, { brand: '', ...f });
}

// A meal of one part with your own numbers: that food, with them ("2 Brötchen", 300 kcal: a
// Brötchen is 150). A food you gave a label (per 100) or a portion size stays as you made it.
function rememberFood(meal) {
  if (!meal || meal.deleted_at || meal.kcal == null || !onePart(meal.text)) return;
  const [f] = foodsFromItems([{ ...Object.fromEntries(NUTRIENTS.map((k) => [k, meal[k] ?? null])), name: meal.text, quality: meal.quality }]);
  if (!f) return;
  const same = sameFood(f.name);
  if (!same) return add('food', store.foods, { brand: '', ...f });
  if (same.deleted_at || same.basis === '100' || same.portion_amount > 0 || f.basis !== 'portion') return;
  const changes = Object.fromEntries(NUTRIENTS.filter((k) => f[k] != null && f[k] !== (same[k] ?? null)).map((k) => [k, f[k]]));
  if (Object.keys(changes).length) updateFood(same.id, changes);
}

// --- training ---

export const liveSports = computed(() => [...store.sports.values()].filter((s) => !s.deleted_at));
export const liveSessions = computed(() => [...store.sessions.values()].filter((s) => !s.deleted_at && s.date).sort(bySessionTime));
// Your sports in the order to offer them (most used lately first)
export const sports = computed(() => sportOrder(liveSports.value, liveSessions.value, today.value));
export const sportOf = (id) => store.sports.get(id) || null;
export const trainingStreakNow = computed(() => trainingStreak(liveSessions.value, today.value, store.settings.target?.streakSessionsPerWeek ?? 2));

export function addSport(name, icon = '') {
  const clean = String(name).trim().slice(0, 60);
  if (!clean) return null;
  // The same name twice is the same sport
  const same = liveSports.value.find((s) => s.name.toLowerCase() === clean.toLowerCase());
  if (same) return same;
  const position = Math.max(0, ...liveSports.value.map((s) => s.position)) + 1;
  return add('sport', store.sports, { name: clean, icon, position });
}

export const updateSport = (id, changes) => update('sport', store.sports, id, changes);
export const sessionCount = (sportId) => liveSessions.value.filter((s) => s.sport_id === sportId).length;

export function deleteSport(id) {
  updateSport(id, { deleted_at: now() });
  showToast(t('sport.deleted'), { label: t('undo'), run: () => updateSport(id, { deleted_at: null }) });
}

// A session of a sport, today and now unless said otherwise, starting like the last one
export function addSession(sportId, { date = today.value, time = date === today.value ? nowTime() : null } = {}) {
  return add('session', store.sessions, {
    date, time, sport_id: sportId, ...sessionDefaults(liveSessions.value, sportId),
    note: '', sets: [], source: 'manual', garmin_id: null, distance_m: null, avg_hr: null, kcal: null,
  });
}

export const updateSession = (id, changes) => update('session', store.sessions, id, changes);

// The same session twice, once yours and once from Garmin (same day and sport)
export const twinsOf = (session) => liveSessions.value.filter((s) => s.id !== session.id && s.date === session.date
  && s.sport_id === session.sport_id && (s.source === 'garmin') !== (session.source === 'garmin'));

// … made one: Garmin's numbers, your effort, note and sets. Returns the id that stays.
export function mergeSessions(a, b) {
  const [g, m] = store.sessions.get(a)?.source === 'garmin' ? [store.sessions.get(a), store.sessions.get(b)] : [store.sessions.get(b), store.sessions.get(a)];
  if (!g || !m) return null;
  updateSession(g.id, { effort: m.effort ?? g.effort, note: m.note || g.note, sets: m.sets?.length ? m.sets : g.sets });
  updateSession(m.id, { deleted_at: now() });
  showToast(t('session.merged'), { label: t('undo'), run: () => updateSession(m.id, { deleted_at: null }) });
  return g.id;
}

export function deleteSession(id) {
  updateSession(id, { deleted_at: now() });
  showToast(t('session.deleted'), { label: t('undo'), run: () => updateSession(id, { deleted_at: null }) });
}

// --- estimates ---

const asking = ref(new Set());
export const isEstimating = (id) => asking.value.has(id);

// Gives a meal that has no numbers yet its numbers: from your foods when it's made only of them,
// else from Claude (or Claude again: force). Offline it stays pending and is asked about later;
// a refusal or a failure is marked so the page offers a retry.
export async function estimate(id, { force = false } = {}) {
  const meal = store.meals.get(id);
  if (!meal || meal.deleted_at || asking.value.has(id)) return;
  if (!force && meal.estimate !== 'pending') return;
  const mine = force ? null : fromFoods(meal.text, liveFoods.value);
  if (mine) return updateMeal(id, { ...mine, estimate: 'foods' });
  if (!store.settings.ai) return;
  const text = meal.text;
  asking.value = new Set(asking.value).add(id);
  try {
    const patch = await api('/estimate', { method: 'POST', body: { text, slot: meal.slot, foods: foodsIn(text, liveFoods.value) } });
    const current = store.meals.get(id);
    // Changed meanwhile (typed over, corrected by hand): keep what you did
    if (current && current.text === text && (force || current.estimate === 'pending')) {
      updateMeal(id, { ...patch, estimate: 'done' });
      learnFoods(patch.items);
    }
  } catch (err) {
    if (err instanceof ApiError && err.status !== 503) {
      updateMeal(id, { estimate: 'failed' });
      if (force) showToast(errorText(err));
    }
    // No connection, or no key: stays pending
  } finally {
    const next = new Set(asking.value);
    next.delete(id);
    asking.value = next;
  }
}

// Meals still waiting for an estimate, asked about when the app is ready, after each sync and
// when your foods change (a food added later fills the meals waiting for it)
function estimatePending() {
  for (const m of liveMeals.value) if (m.estimate === 'pending') estimate(m.id);
}
watch(() => [off.state.ready, off.state.lastSync, store.settings.ai, liveFoods.value], () => {
  if (off.state.ready) estimatePending();
});

// --- body ---

export const weight = computed(() => latestWeight([...store.measurements.values()]));
export const weighIn = computed(() => lastWeighIn([...store.measurements.values()]));

export const liveMeasurements = computed(() => [...store.measurements.values()].filter((m) => !m.deleted_at && m.date));

// A body measurement (weight in kg, waist in cm, … lib/trends.js BODY_KINDS). One per day and
// kind: a second one that day replaces the first (and becomes yours, if Garmin's was there).
export function logMeasurement(kind, value, date = today.value) {
  const same = [...store.measurements.values()].find((m) => !m.deleted_at && m.kind === kind && m.date === date);
  if (same) return update('measurement', store.measurements, same.id, { value, source: 'manual' });
  return add('measurement', store.measurements, { date, kind, value, source: 'manual' });
}

export const logWeight = (value, date = today.value) => logMeasurement('weight', value, date);

export const updateMeasurement = (id, changes) => update('measurement', store.measurements, id, changes);

export function deleteMeasurement(id) {
  updateMeasurement(id, { deleted_at: now() });
  showToast(t('body.deleted'), { label: t('undo'), run: () => updateMeasurement(id, { deleted_at: null }) });
}

// --- habits: set up by you, ticked once a day ---

export const habits = computed(() => [...store.habits.values()].filter((h) => !h.deleted_at)
  .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)));
const done = computed(() => doneDates([...store.ticks.values()]));
export const isDone = (habitId, date = today.value) => !!done.value.get(habitId)?.has(date);
export const streakOf = (habitId) => streak(done.value.get(habitId), today.value);

export function addHabit(name, icon = '') {
  const clean = String(name).trim().slice(0, 60);
  if (!clean) return null;
  const same = habits.value.find((h) => h.name.toLowerCase() === clean.toLowerCase());
  if (same) return same;
  const position = Math.max(0, ...habits.value.map((h) => h.position)) + 1;
  return add('habit', store.habits, { name: clean, icon, position });
}

export const updateHabit = (id, changes) => update('habit', store.habits, id, changes);

export function deleteHabit(id) {
  updateHabit(id, { deleted_at: now() });
  showToast(t('habit.deleted'), { label: t('undo'), run: () => updateHabit(id, { deleted_at: null }) });
}

// Done ↔ not done on a day. Unticking deletes every tick of that day (two devices may have made one each).
export function toggleHabit(habitId, date = today.value) {
  const ticks = [...store.ticks.values()].filter((x) => !x.deleted_at && x.habit_id === habitId && x.date === date);
  if (ticks.length) for (const x of ticks) update('tick', store.ticks, x.id, { deleted_at: now() });
  else add('tick', store.ticks, { habit_id: habitId, date });
}

// --- Garmin: its days come with the sync (read only); login and "now" go to the server ---

export const garminDays = computed(() => [...store.days.values()].filter((d) => !d.deleted_at && d.date));
export const garminDay = (date) => store.days.get(date) || null;

async function garminCall(path, body) {
  const settings = await api(`/garmin/${path}`, { method: 'POST', body });
  off.state.settings = { ...off.state.settings, ...settings };
  if (!settings.mfa) sync(); // what came from Garmin, onto this device
  return settings;
}
export const garminLogin = (email, password) => garminCall('login', { email, password });
export const garminCode = (code) => garminCall('code', { code });
export const garminLogout = () => garminCall('logout');
export const garminSync = () => garminCall('sync');

// --- the target: what you burn (Garmin's, else the settings' base) + the goal's offset ---

export const targetOn = (date) => dayTarget(store.settings.target, weightTrend(liveMeasurements.value, date), garminBurn(garminDays.value, date));
export const target = computed(() => targetOn(today.value));

// --- the week and the trends (lib/trends.js): everything gathered once, by date ---

export const trendInput = computed(() => trendData({
  meals: liveMeals.value,
  sessions: liveSessions.value,
  days: garminDays.value,
  measurements: liveMeasurements.value,
  ticks: [...store.ticks.values()],
  habits: habits.value,
}));

export async function saveTarget(changes) {
  const settings = await api('/settings', { method: 'PATCH', body: { target: changes } });
  off.state.settings = settings;
  return settings;
}

export async function saveNudges(changes) {
  const settings = await api('/settings', { method: 'PATCH', body: { nudges: changes } });
  off.state.settings = settings;
  return settings;
}

export function setSettings(settings) {
  off.state.settings = settings;
}
