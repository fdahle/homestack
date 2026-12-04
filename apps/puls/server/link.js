// Puls on Start: what the card shows (GET /api/link/today), what Start may write
// (POST /api/link/meal, /habit, /weight) and what its search finds (GET /api/link/search?q=),
// server to server with a token (kit/links.js).
// Every write goes through the same checks as a device's sync, and the devices get it with
// their next sync. Each answer is the card again, so Start shows the change at once.
//
// The day's numbers come from the same functions the pages use (web/src/lib, copied into the
// image by the Dockerfile), so Start and Puls never disagree about the target or the quality.

import { randomUUID } from 'node:crypto';
import { BadRequest } from './kit/errors.js';
import { UUID } from './kit/sync.js';
import { localDate } from './db.js';
import { dayTarget, dayTotals, foodKey, foodLabel, foodsFromItems, foodsIn, fromFoods, fromLibrary, garminBurn, kcalState, mealKey, mealLibrary, slotFor, usual, weightTrend } from '../web/src/lib/food.js';
import { doneDates, lastWeighIn, streak } from '../web/src/lib/habits.js';
import { addDays, formatMinutes, weekStart } from '../web/src/lib/training.js';
import { search as match, searchQuery } from './search.js';

const pad = (n) => String(n).padStart(2, '0');
const clock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const WEIGH_IN_DAYS = 7; // ask for the weight on Start when the last one is older than this

// estimate({ text, slot }) → the numbers (estimate.js), or throws; aiOn() whether to ask at all.
// waitMs: how long a new meal's answer waits for Claude before it goes out as "wird geschätzt".
export function createLink({ puls, target, estimate, aiOn, garminStatus = () => null, summaryFor = () => null, now = () => new Date(), waitMs = 8000 }) {
  const day = () => localDate(now());

  // The meals logged before, from the last months (enough for the usual ones)
  const library = (today) => mealLibrary(puls.live('meal', 'date >= ?', addDays(today, -180)));

  function card() {
    const date = day();
    const meals = puls.live('meal', 'date = ?', date);
    const totals = dayTotals(meals);
    const weights = puls.live('measurement', "kind = 'weight'");
    const weighIn = lastWeighIn(weights);
    const burn = garminBurn(puls.live('day', 'date >= ? AND date <= ?', addDays(date, -7), date), date);
    const goal = dayTarget(target(), weightTrend(weights, date), burn);
    const slot = slotFor(clock(now()));
    const g = garminStatus();
    const garmin = g && (g.needsLogin || g.error) ? { paused: true, error: g.error || 'login', needsLogin: Boolean(g.needsLogin), errorAt: g.errorAt || null, path: '/settings/garmin' } : null;
    const summary = summaryFor();

    const start = weekStart(date);
    const sessions = puls.live('session', 'date >= ? AND date <= ?', start, date);
    const sports = new Map(puls.live('sport', '1').map((s) => [s.id, s]));
    const habits = puls.live('habit', '1').sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
    const done = doneDates(puls.live('tick', 'date >= ?', addDays(date, -400)));

    return {
      date,
      path: '/',
      food: {
        kcal: totals.kcal,
        protein: totals.protein,
        quality: totals.quality,
        meals: totals.meals,
        pending: totals.pending,
        target: { low: goal.low, high: goal.high, protein: goal.protein, garmin: burn ? { resting: burn.resting, active: burn.active, as_of: burn.asOf } : null },
        state: kcalState(totals.kcal, goal),
        slot,
        usual: usual(library(date), slot).map((e) => e.text),
        path: '/food',
      },
      training: {
        week: { count: sessions.length, minutes: sessions.reduce((sum, s) => sum + (s.minutes || 0), 0) },
        today: sessions.filter((s) => s.date === date).map((s) => {
          const sport = sports.get(s.sport_id);
          return { id: s.id, sport: sport?.name || '', icon: sport?.icon || '', minutes: s.minutes, path: `/training/session/${s.id}` };
        }),
        path: '/training',
      },
      habits: habits.map((h) => ({ id: h.id, name: h.name, icon: h.icon, done: !!done.get(h.id)?.has(date), streak: streak(done.get(h.id), date) })),
      weight: weighIn,
      weigh_in: !weighIn || weighIn.date <= addDays(date, -WEIGH_IN_DAYS),
      ...(garmin ? { garmin } : {}),
      ...(summary ? { summary } : {}),
    };
  }

  const stamp = () => {
    const at = now().toISOString();
    return { created_at: at, updated_at: at };
  };

  // Claude's parts as your foods, those you don't have yet (lib/food.js foodsFromItems)
  function learnFoods(items) {
    const have = new Set(puls.foodNames().map(foodKey));
    const fresh = foodsFromItems(items).filter((f) => !have.has(foodKey(f.name)));
    if (fresh.length) puls.write(fresh.map((f) => ({ kind: 'food', id: randomUUID(), patch: { ...f, ...stamp() } })));
  }

  // A meal from Start: a known one gets its numbers from the library, one made of your foods
  // from those, a new one is asked about (with your values for the parts you have). The answer
  // waits a few seconds for Claude; if it takes longer, the meal is written when it comes.
  async function logMeal(body) {
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 1000) throw new BadRequest('bad_text');
    const date = day();
    const time = clock(now());
    const slot = slotFor(time);
    const known = library(date).find((e) => e.key === mealKey(text));
    const foods = puls.live('food');
    const mine = known ? null : fromFoods(text, foods);
    const id = randomUUID();
    puls.write([{
      kind: 'meal', id, patch: {
        date, time, slot, text, kcal: null, protein: null, quality: null, quality_note: '', items: [], estimate: 'pending',
        ...(known ? fromLibrary(known) : mine ? { ...mine, estimate: 'foods' } : {}), ...stamp(),
      },
    }]);
    if (!known && !mine && aiOn()) {
      const asked = estimate({ text, slot, foods: foodsIn(text, foods) }).then((numbers) => {
        // Changed meanwhile on a device (corrected, deleted): leave it
        const [meal] = puls.live('meal', 'id = ?', id);
        if (meal?.estimate === 'pending' && meal.text === text) {
          puls.write([{ kind: 'meal', id, patch: { ...numbers, estimate: 'done', updated_at: now().toISOString() } }]);
          learnFoods(numbers.items);
        }
      }).catch((err) => {
        // Stays "pending": Puls asks again when it's next opened
        console.warn(`Meal from Start not estimated (${err.code || err.message})`);
      });
      await Promise.race([asked, new Promise((resolve) => setTimeout(resolve, waitMs).unref())]);
    }
    return card();
  }

  // A habit done (or not) today. Unticking removes every tick of the day, as on the devices.
  function tickHabit(body) {
    const habitId = String(body.habit_id ?? '');
    if (!UUID.test(habitId) || !puls.live('habit', 'id = ?', habitId).length) throw new BadRequest('bad_habit');
    if (typeof body.done !== 'boolean') throw new BadRequest('bad_done');
    const date = day();
    const ticks = puls.live('tick', 'habit_id = ? AND date = ?', habitId, date);
    if (body.done && !ticks.length) puls.write([{ kind: 'tick', id: randomUUID(), patch: { habit_id: habitId, date, ...stamp() } }]);
    if (!body.done && ticks.length) {
      const at = now().toISOString();
      puls.write(ticks.map((x) => ({ kind: 'tick', id: x.id, patch: { deleted_at: at, updated_at: at } })));
    }
    return card();
  }

  // Today's weight; a second one the same day replaces the first
  function logWeight(body) {
    const value = Math.round(Number(body.value) * 10) / 10;
    if (typeof body.value !== 'number' || !Number.isFinite(value) || value < 20 || value > 400) throw new BadRequest('bad_weight');
    const date = day();
    const [same] = puls.live('measurement', "kind = 'weight' AND date = ?", date);
    if (same) puls.write([{ kind: 'measurement', id: same.id, patch: { value, source: 'manual', updated_at: now().toISOString() } }]);
    else puls.write([{ kind: 'measurement', id: randomUUID(), patch: { date, kind: 'weight', value, source: 'manual', ...stamp() } }]);
    return card();
  }

  // Start's search (search.js): your sports by name, your foods by name or brand, the meals
  // you logged (each text once, the latest), and sessions by their note or gym exercises.
  // → { hits: [{ id, title, detail, path, kind }], more }. A note itself never leaves Puls.
  function find(raw) {
    const q = searchQuery(raw);
    if (!q) throw new BadRequest('bad_query');
    const sessions = puls.live('session', "date != ''").sort((a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || ''));
    const sports = puls.live('sport', '1').sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
    const sportById = new Map(sports.map((s) => [s.id, s]));
    const uses = new Map();
    for (const s of sessions) uses.set(s.sport_id, (uses.get(s.sport_id) || 0) + 1);
    const seen = new Set();
    const meals = puls.live('meal', "text != ''")
      .sort((a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || ''))
      .filter((m) => !seen.has(mealKey(m.text)) && seen.add(mealKey(m.text)));
    const foods = puls.live('food', "name != ''");
    const kcal = (n) => (n == null ? '' : `${n} kcal`);
    const items = [
      ...sports.map((x) => ({ kind: 'sport', x })),
      ...foods.map((x) => ({ kind: 'food', x })),
      ...meals.map((x) => ({ kind: 'meal', x })),
      ...sessions.map((x) => ({ kind: 'session', x })),
    ];
    return match(q, items, {
      titles: ({ kind, x }) => (kind === 'sport' ? x.name : kind === 'food' ? [x.name, foodLabel(x)] : kind === 'meal' ? x.text : []),
      other: ({ kind, x }) => (kind === 'session' ? [x.note || '', ...x.sets.map((s) => s.exercise)] : kind === 'meal' ? x.items.map((it) => it.name) : []),
      hit: ({ kind, x }) => {
        if (kind === 'sport') {
          const n = uses.get(x.id) || 0;
          return { id: x.id, title: x.name, detail: n === 1 ? '1 Training' : `${n} Trainings`, path: `/training?sport=${x.id}`, kind };
        }
        if (kind === 'food') {
          const per = x.basis === '100' ? ` / 100 ${x.unit || 'g'}` : '';
          return { id: x.id, title: x.name, detail: [x.brand, x.kcal != null && `${kcal(x.kcal)}${per}`].filter(Boolean).join(' · '), path: `/settings/foods/${x.id}`, kind };
        }
        if (kind === 'meal') return { id: x.id, title: x.text, detail: [x.date, kcal(x.kcal)].filter(Boolean).join(' · '), path: `/food/meal/${x.id}`, kind };
        const sport = sportById.get(x.sport_id);
        return { id: x.id, title: sport?.name || 'Training', detail: [x.date, formatMinutes(x.minutes)].filter(Boolean).join(' · '), path: `/training/session/${x.id}`, kind };
      },
    });
  }

  return { card, logMeal, tickHabit, logWeight, search: find };
}
