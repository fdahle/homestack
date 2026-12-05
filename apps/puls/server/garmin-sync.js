// What Garmin's answers become in Puls (garmin.js does the asking):
//   activities → sessions (source garmin, once per activity: garmin_id), in your sports
//   daily values → a row in `days` (steps, kcal, sleep, HRV, resting HR, Body Battery, stress)
//   weigh-ins → measurements (only on days you didn't weigh yourself)
// The mapping functions are plain (tested with made-up answers in garmin-sync.test.js);
// syncGarmin() asks for a range of days and writes what came.

import { randomUUID } from 'node:crypto';

// Garmin's activity types → your sports (name, emoji). A type not listed becomes a sport of its own.
const SPORTS = [
  [['running', 'trail_running', 'treadmill_running', 'track_running', 'indoor_running', 'virtual_run', 'ultra_run'], 'Laufen', '🏃'],
  [['cycling', 'road_biking', 'mountain_biking', 'gravel_cycling', 'indoor_cycling', 'virtual_ride', 'e_bike_fitness', 'e_bike_mountain', 'bmx', 'cyclocross'], 'Radfahren', '🚴'],
  [['lap_swimming', 'open_water_swimming', 'swimming'], 'Schwimmen', '🏊'],
  [['strength_training', 'indoor_cardio', 'hiit', 'fitness_equipment'], 'Gym', '🏋️'],
  [['bouldering', 'indoor_climbing', 'rock_climbing', 'climbing'], 'Bouldern', '🧗'],
  [['yoga', 'pilates', 'breathwork'], 'Yoga', '🧘'],
  [['hiking', 'mountaineering'], 'Wandern', '🥾'],
  [['walking', 'casual_walking', 'speed_walking'], 'Gehen', '🚶'],
  [['resort_skiing_snowboarding_ws', 'backcountry_skiing_snowboarding_ws', 'cross_country_skiing_ws', 'skate_skiing_ws'], 'Skifahren', '⛷️'],
  [['rowing', 'indoor_rowing'], 'Rudern', '🚣'],
  [['tennis', 'padel', 'pickleball'], 'Tennis', '🎾'],
  [['soccer', 'football'], 'Fußball', '⚽'],
];
const BY_TYPE = new Map(SPORTS.flatMap(([types, name, icon]) => types.map((t) => [t, { name, icon }])));

export function sportFor(typeKey) {
  const key = String(typeKey || 'other');
  if (BY_TYPE.has(key)) return BY_TYPE.get(key);
  const name = key.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  return { name: key === 'other' ? 'Sport' : name, icon: '🏅' };
}

const int = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.round(Number(v)) : null);
const positive = (v) => (int(v) > 0 ? int(v) : null);

// An activity from Garmin's list → the fields of a session (and its sport)
export function toSession(a) {
  const start = String(a.startTimeLocal || '');
  return {
    garmin_id: String(a.activityId),
    date: start.slice(0, 10),
    time: /^\d{2}:\d{2}/.test(start.slice(11, 16)) ? start.slice(11, 16) : null,
    minutes: a.duration ? Math.max(1, Math.round(a.duration / 60)) : null,
    distance_m: positive(a.distance),
    avg_hr: int(a.averageHR) >= 20 && int(a.averageHR) <= 250 ? int(a.averageHR) : null,
    kcal: positive(a.calories),
    note: String(a.activityName || '').slice(0, 200),
    sport: sportFor(a.activityType?.typeKey),
  };
}

// Garmin's GMT times come as "2026-11-30T10:47:00.0" (no zone) or as milliseconds
function gmt(value) {
  if (value == null || value === '') return null;
  const d = typeof value === 'number' ? new Date(value) : new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const byDate = (list, key = 'calendarDate') => new Map((Array.isArray(list) ? list : []).filter((x) => x?.[key]).map((x) => [x[key], x]));

// The range answers plus the per-day ones → date → the values for `days`
//   ranges: { calories, rhr, steps, hrv, bodyBattery }   perDay: { [date]: { summary, sleep } }
export function toDays(dates, ranges, perDay = {}) {
  const calories = byDate(ranges.calories);
  const rhr = byDate(ranges.rhr);
  const steps = byDate(ranges.steps);
  const hrv = byDate(ranges.hrv?.hrvSummaries);
  const battery = byDate(ranges.bodyBattery, 'date');
  const out = new Map();
  for (const date of dates) {
    const summary = perDay[date]?.summary || {};
    const sleep = perDay[date]?.sleep?.dailySleepDTO || {};
    const levels = (battery.get(date)?.bodyBatteryValuesArray || []).map((v) => v?.[1]).filter((v) => Number.isFinite(v));
    const values = {
      steps: int(summary.totalSteps ?? steps.get(date)?.totalSteps),
      active_kcal: int(summary.activeKilocalories ?? calories.get(date)?.active),
      resting_kcal: int(summary.bmrKilocalories ?? calories.get(date)?.resting),
      sleep_min: sleep.sleepTimeSeconds ? Math.round(sleep.sleepTimeSeconds / 60) : null,
      sleep_score: int(sleep.sleepScores?.overall?.value),
      hrv: int(hrv.get(date)?.lastNightAvg),
      hrv_status: hrv.get(date)?.status ? String(hrv.get(date).status).slice(0, 20) : null,
      rhr: int(summary.restingHeartRate ?? rhr.get(date)?.value),
      bb_high: int(summary.bodyBatteryHighestValue ?? (levels.length ? Math.max(...levels) : null)),
      bb_low: int(summary.bodyBatteryLowestValue ?? (levels.length ? Math.min(...levels) : null)),
      stress: int(summary.averageStressLevel) > 0 ? int(summary.averageStressLevel) : null,
      // When the watch last gave Garmin data (so "today" is only as fresh as that)
      as_of: gmt(summary.lastSyncTimestampGMT),
    };
    if (Object.values(values).some((v) => v !== null)) out.set(date, values);
  }
  return out;
}

// Garmin's weigh-ins → [{ date, kg }], the day's latest (Garmin counts in grams)
export function toWeights(range) {
  return (range?.dailyWeightSummaries || [])
    .map((d) => ({ date: d.summaryDate, grams: d.latestWeight?.weight }))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date || '') && d.grams > 0)
    .map((d) => ({ date: d.date, kg: Math.round(d.grams / 100) / 10 }));
}

// --- the sync ---

export function datesFrom(from, to) {
  const out = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

// Asks Garmin about the days from … to and writes what came. api: a garminconnect-js Garmin.
// A call that fails is left out (the others still count); the error of the first is rethrown at
// the end if nothing at all came back, so an expired login shows as such.
export async function syncGarmin({ api, puls, from, to, now = () => new Date() }) {
  const dates = datesFrom(from, to);
  const errors = [];
  const ask = async (fn) => {
    try {
      return await fn();
    } catch (err) {
      errors.push(err);
      return null;
    }
  };

  const [calories, rhr, steps, hrv, bodyBattery, weighIns, activities] = [
    await ask(() => api.getCaloriesDaily(from, to)),
    await ask(() => api.getRhrDaily(from, to)),
    await ask(() => api.getDailySteps(from, to)),
    await ask(() => api.getHrvDataRange(from, to)),
    await ask(() => api.getBodyBattery(from, to)),
    await ask(() => api.getWeighIns(from, to)),
    await ask(() => api.getActivitiesByDate(from, to)),
  ];
  // Sleep, stress and the watch's last sync come per day only
  const perDay = {};
  for (const date of dates) {
    const [summary, sleep] = await Promise.all([
      ask(() => api.getUserSummary(date)),
      ask(() => api.getSleepData(date)),
    ]);
    perDay[date] = { summary, sleep };
  }
  if (errors.length && [calories, rhr, steps, hrv, bodyBattery, weighIns, activities].every((x) => x == null)) throw errors[0];

  // Days
  const days = toDays(dates, { calories, rhr, steps, hrv, bodyBattery }, perDay);
  for (const [date, values] of days) {
    puls.putDay(date, values, { summary: perDay[date]?.summary ?? null, sleep: perDay[date]?.sleep?.dailySleepDTO ?? null });
  }

  // Activities → sessions, each once (one you deleted here stays deleted)
  const at = now().toISOString();
  const known = puls.garminIds();
  const sports = new Map(puls.live('sport', '1').map((s) => [s.name.toLowerCase(), s.id]));
  let position = Math.max(0, ...puls.live('sport', '1').map((s) => s.position));
  let sessions = 0;
  for (const a of Array.isArray(activities) ? activities : []) {
    if (!a?.activityId) continue;
    const { sport, ...session } = toSession(a);
    if (known.has(session.garmin_id) || !/^\d{4}-\d{2}-\d{2}$/.test(session.date)) continue;
    let sportId = sports.get(sport.name.toLowerCase());
    if (!sportId) {
      sportId = randomUUID();
      puls.write([{ kind: 'sport', id: sportId, patch: { name: sport.name, icon: sport.icon, position: ++position, created_at: at, updated_at: at } }]);
      sports.set(sport.name.toLowerCase(), sportId);
    }
    puls.write([{ kind: 'session', id: randomUUID(), patch: { ...session, sport_id: sportId, effort: null, sets: [], source: 'garmin', created_at: at, updated_at: at } }]);
    known.add(session.garmin_id);
    sessions++;
  }

  // Weigh-ins: yours win; Garmin's fills days you didn't weigh yourself (and follows its own changes)
  let weights = 0;
  for (const { date, kg } of toWeights(weighIns)) {
    const same = puls.live('measurement', "kind = 'weight' AND date = ?", date);
    if (same.some((m) => m.source !== 'garmin')) continue;
    if (same.length) {
      if (same[0].value !== kg) puls.write([{ kind: 'measurement', id: same[0].id, patch: { value: kg, updated_at: at } }]);
      continue;
    }
    puls.write([{ kind: 'measurement', id: randomUUID(), patch: { date, kind: 'weight', value: kg, source: 'garmin', created_at: at, updated_at: at } }]);
    weights++;
  }

  return { days: days.size, sessions, weights, failed: errors.length };
}
