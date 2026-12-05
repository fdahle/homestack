// The weekly picture and the longer trends as plain functions (no Vue, tested in trends.test.js):
// a week (or any stretch of days) summed up, the same for many weeks in a row, the body
// measurements as curves, and a few gentle nudges from how a week compares with the ones before.
//
// A day counts for food once it's over (today's meals are still coming): the averages are over
// the days before today that have meals. Training counts today too. Garmin's sleep, HRV and resting
// heart rate are the morning's, so today's count; its steps only once the day is over.

import { dayNutrients, dayTarget, dayTotals, garminBurn, kcalState, NUTRIENTS, qualityOf } from './food.js';
import { doneDates } from './habits.js';
import { addDays, bySport, weekStart } from './training.js';

// What you can measure, with its unit and a sensible range for the input. Weight first.
export const BODY_KINDS = [
  { kind: 'weight', unit: 'kg', min: 20, max: 400 },
  { kind: 'waist', unit: 'cm', min: 30, max: 250 },
  { kind: 'hip', unit: 'cm', min: 30, max: 250 },
  { kind: 'chest', unit: 'cm', min: 30, max: 250 },
  { kind: 'arm', unit: 'cm', min: 10, max: 100 },
  { kind: 'thigh', unit: 'cm', min: 20, max: 150 },
  { kind: 'body_fat', unit: '%', min: 2, max: 70 },
];
export const bodyKind = (kind) => BODY_KINDS.find((k) => k.kind === kind) || { kind, unit: '', min: 0, max: 1000 };

// An effort that wasn't given (Garmin's sessions, quick ones) counts as the middle
export const DEFAULT_EFFORT = 3;
// Training load: minutes × effort (1–5), the usual "session RPE" on Puls's scale
export const loadOf = (s) => (s.minutes || 0) * (s.effort || DEFAULT_EFFORT);

const avg = (values) => {
  const list = values.filter((v) => v != null && Number.isFinite(v));
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
};
const round = (v, digits = 0) => (v == null ? null : Math.round(v * 10 ** digits) / 10 ** digits);

// Every date from `from` to `to`, both included
export function datesFrom(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

// A kind's measurements as one value per day (the latest written wins), oldest first → [{ date, value, id }]
export function series(measurements, kind) {
  const byDate = new Map();
  for (const m of measurements) {
    if (m.deleted_at || m.kind !== kind || m.value == null || !m.date) continue;
    const have = byDate.get(m.date);
    if (!have || (m.updated_at || '') > (have.updated_at || '')) byDate.set(m.date, m);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).map((m) => ({ date: m.date, value: m.value, id: m.id }));
}

// The value on a date: the latest one on or before it (or null)
export function valueOn(points, date) {
  let found = null;
  for (const p of points) {
    if (p.date > date) break;
    found = p.value;
  }
  return found;
}

// Each point with the average of the points in the `days` days up to it (a calmer weight curve)
export function movingAverage(points, days = 7) {
  return points.map((p, i) => {
    const from = addDays(p.date, -(days - 1));
    const window = [];
    for (let j = i; j >= 0 && points[j].date >= from; j--) window.push(points[j].value);
    return { ...p, avg: round(avg(window), 1) };
  });
}

// Everything the summaries read, gathered once: by date where it helps
export function trendData({ meals = [], sessions = [], days = [], measurements = [], ticks = [], habits = [] }) {
  const group = (items) => {
    const map = new Map();
    for (const x of items) {
      if (x.deleted_at || !x.date) continue;
      if (!map.has(x.date)) map.set(x.date, []);
      map.get(x.date).push(x);
    }
    return map;
  };
  const garminDays = days.filter((d) => !d.deleted_at && d.date);
  const live = measurements.filter((m) => !m.deleted_at);
  return {
    mealsBy: group(meals),
    sessionsBy: group(sessions),
    garminDays,
    garminBy: new Map(garminDays.map((d) => [d.date, d])),
    weights: series(live, 'weight'),
    measurements: live,
    done: doneDates(ticks),
    habits: habits.filter((h) => !h.deleted_at),
  };
}

// A day's food against that day's target (Garmin's burn and the weight then), or null without meals
export function foodDay(data, date, settings) {
  const meals = data.mealsBy.get(date) || [];
  if (!meals.length) return null;
  const totals = dayTotals(meals);
  const target = dayTarget(settings, valueOn(data.weights, date), garminBurn(data.garminDays, date));
  return {
    date, kcal: totals.kcal, protein: totals.protein, quality: totals.quality, pending: totals.pending,
    low: target.low, high: target.high, proteinTarget: target.protein, state: kcalState(totals.kcal, target),
  };
}

// How much of the food was good, okay or poor, weighted by kcal like a day's quality → { good, ok, poor } (shares) or null
export function qualityShares(meals) {
  const kcal = { good: 0, ok: 0, poor: 0 };
  for (const m of meals) if (m.quality && !m.deleted_at) kcal[m.quality] += Math.max(m.kcal ?? 300, 20);
  const all = kcal.good + kcal.ok + kcal.poor;
  return all ? { good: kcal.good / all, ok: kcal.ok / all, poor: kcal.poor / all } : null;
}

// A stretch of days, from `from` to `to`, summed up. settings: the target's settings.
export function summarize(data, from, to, settings, today) {
  const dates = datesFrom(from, to);
  const over = dates.filter((d) => d < today);
  const upToToday = dates.filter((d) => d <= today);

  // --- food: the days that are over ---
  const foodDays = over.map((d) => foodDay(data, d, settings)).filter(Boolean);
  const foodMeals = foodDays.flatMap((f) => data.mealsBy.get(f.date));
  const proteinDays = foodDays.filter((f) => f.proteinTarget);
  const dayLabels = foodDays.map((f) => dayNutrients(data.mealsBy.get(f.date) || [])).filter(Boolean);
  const extraKeys = NUTRIENTS.slice(2);
  const avgNutrients = dayLabels.length
    ? Object.fromEntries(extraKeys.map((k) => [k, round(avg(dayLabels.map((n) => n[k])), 1)]))
    : null;
  const food = {
    days: foodDays.length,
    kcal: round(avg(foodDays.map((f) => f.kcal))),
    protein: round(avg(foodDays.map((f) => f.protein))),
    low: round(avg(foodDays.map((f) => f.low))),
    high: round(avg(foodDays.map((f) => f.high))),
    proteinTarget: round(avg(proteinDays.map((f) => f.proteinTarget))),
    inRange: foodDays.filter((f) => f.state === 'in').length,
    over: foodDays.filter((f) => f.state === 'over').length,
    under: foodDays.filter((f) => f.state === 'under').length,
    proteinMet: proteinDays.filter((f) => f.protein >= f.proteinTarget).length,
    proteinDays: proteinDays.length,
    quality: qualityOf(foodMeals),
    shares: qualityShares(foodMeals),
    nutrients: avgNutrients && Object.values(avgNutrients).some((v) => v != null) ? avgNutrients : null,
  };

  // --- training: up to today ---
  const sessions = upToToday.flatMap((d) => data.sessionsBy.get(d) || []);
  const training = {
    count: sessions.length,
    minutes: sessions.reduce((s, x) => s + (x.minutes || 0), 0),
    load: sessions.reduce((s, x) => s + loadOf(x), 0),
    distance: sessions.reduce((s, x) => s + (x.distance_m || 0), 0),
    sports: bySport(sessions),
  };

  // --- recovery (Garmin) ---
  const mornings = upToToday.map((d) => data.garminBy.get(d)).filter(Boolean);
  const whole = over.map((d) => data.garminBy.get(d)).filter(Boolean);
  const sleeps = mornings.filter((d) => d.sleep_min > 0);
  const recovery = mornings.length || whole.length ? {
    sleep: round(avg(sleeps.map((d) => d.sleep_min))),
    sleepDays: sleeps.length,
    sleepScore: round(avg(mornings.map((d) => d.sleep_score || null))),
    hrv: round(avg(mornings.map((d) => d.hrv || null))),
    rhr: round(avg(mornings.map((d) => d.rhr || null))),
    steps: round(avg(whole.map((d) => d.steps || null))),
    stress: round(avg(whole.map((d) => d.stress || null))),
  } : null;

  // --- body: each kind measured by the end of it ---
  const body = BODY_KINDS.map(({ kind }) => {
    const points = kind === 'weight' ? data.weights : series(data.measurements, kind);
    const last = valueOn(points, to);
    if (last == null) return null;
    const before = valueOn(points, addDays(from, -1));
    const first = before ?? points.find((p) => p.date >= from && p.date <= to)?.value ?? last;
    const month = valueOn(points, addDays(to, -28));
    return { kind, first, last, change: round(last - first, 1), change28: month == null ? null : round(last - month, 1), measured: points.some((p) => p.date >= from && p.date <= to) };
  }).filter(Boolean);

  // --- habits ---
  const habits = data.habits.map((h) => ({
    id: h.id, name: h.name, icon: h.icon,
    done: upToToday.filter((d) => data.done.get(h.id)?.has(d)).length,
    of: upToToday.length,
  }));

  return { from, to, days: upToToday.length, food, training, recovery, body, habits };
}

// The days of a week, each with its food (today's too, marked) and training, for the week's small charts
export function weekDays(data, start, settings, today) {
  return datesFrom(start, addDays(start, 6)).map((date) => {
    const sessions = date <= today ? data.sessionsBy.get(date) || [] : [];
    return {
      date,
      future: date > today,
      today: date === today,
      food: date <= today ? foodDay(data, date, settings) : null,
      minutes: sessions.reduce((s, x) => s + (x.minutes || 0), 0),
      load: sessions.reduce((s, x) => s + loadOf(x), 0),
    };
  });
}

// The last `count` weeks up to this one, oldest first, each summed up (with its Monday as `start`)
export function weekly(data, settings, today, count = 12) {
  const last = weekStart(today);
  return Array.from({ length: count }, (_, i) => {
    const start = addDays(last, -7 * (count - 1 - i));
    return { start, ...summarize(data, start, addDays(start, 6), settings, today) };
  });
}

// --- nudges: a few gentle words on a week, against the weeks before it ---
//
// week: summarize() of the week; before: the weeks before it (oldest first, up to 4);
// goal: 'lose' | 'hold' | 'gain'; elapsed: how many of its days have begun (7 for a past week).
// → up to 3 [{ key, tone: 'warn' | 'good', params }], the things worth a look first.

export function nudges(week, before, { goal = 'hold', elapsed = 7 } = {}) {
  const out = [];
  const add = (key, tone, params = {}) => out.push({ key, tone, params });
  const f = week.food;
  const tr = week.training;
  const r = week.recovery;

  // Food
  if (f.proteinDays >= 3 && f.proteinMet <= f.proteinDays / 2) add('proteinLow', 'warn', { n: f.proteinMet, days: f.proteinDays });
  if (f.days >= 3 && f.over >= Math.max(3, Math.ceil(f.days / 2))) add('overOften', 'warn', { n: f.over, days: f.days });
  if (f.days >= 3 && f.shares && f.shares.poor >= 0.4) add('qualityLow', 'warn', { pct: Math.round(f.shares.poor * 100) });

  // Training: much more than lately, or nothing yet
  const trained = before.filter((w) => w.training.count > 0);
  const baseLoad = trained.length >= 2 ? avg(before.map((w) => w.training.load)) : null;
  if (baseLoad && elapsed >= 3 && tr.load > baseLoad * 1.5) add('loadJump', 'warn', { pct: Math.round((tr.load / baseLoad - 1) * 100) });
  if (!tr.count && elapsed >= 4 && trained.length) add('noTraining', 'warn');

  // Recovery: sleep, and the resting heart rate or HRV against the weeks before
  if (r?.sleep != null && r.sleepDays >= 3 && r.sleep < 420) add('sleepShort', 'warn', { h: Math.floor(r.sleep / 60), m: String(Math.round(r.sleep % 60)).padStart(2, '0') });
  const baseRhr = avg(before.map((w) => w.recovery?.rhr));
  if (r?.rhr && baseRhr && r.rhr >= baseRhr + 5) add('rhrUp', 'warn', { n: Math.round(r.rhr - baseRhr) });
  const baseHrv = avg(before.map((w) => w.recovery?.hrv));
  if (r?.hrv && baseHrv && r.hrv < baseHrv * 0.9) add('hrvDown', 'warn', { pct: Math.round((1 - r.hrv / baseHrv) * 100) });

  // The weight over four weeks, against the goal
  const w = week.body.find((b) => b.kind === 'weight');
  if (w?.change28 != null) {
    if (goal === 'lose' && w.change28 >= 0.5) add('weightUp', 'warn', { kg: w.change28 });
    if (goal === 'gain' && w.change28 <= -0.5) add('weightDown', 'warn', { kg: -w.change28 });
    if (goal === 'lose' && w.change28 <= -0.3) add('weightLost', 'good', { kg: -w.change28 });
    if (goal === 'gain' && w.change28 >= 0.3) add('weightGained', 'good', { kg: w.change28 });
  }

  // What went well
  if (f.proteinDays >= 4 && f.proteinMet === f.proteinDays) add('proteinGood', 'good');
  if (f.days >= 4 && f.inRange >= f.days - 1) add('inRange', 'good', { n: f.inRange, days: f.days });
  if (tr.count >= 3 && !out.some((n) => n.key === 'loadJump')) add('trainingSteady', 'good', { n: tr.count });
  if (f.days >= 3 && f.shares && f.shares.good >= 0.7) add('qualityGood', 'good');

  // The warnings first, at most three; a good word keeps a place when there is one
  const warn = out.filter((n) => n.tone === 'warn');
  const good = out.filter((n) => n.tone === 'good');
  return [...warn.slice(0, good.length ? 2 : 3), ...good].slice(0, 3);
}
