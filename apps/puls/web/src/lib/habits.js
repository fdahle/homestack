// Habits and the weigh-in as plain functions (no Vue, tested in habits.test.js): which habits
// are done on a day, how many days in a row, and the last weight you entered.

import { addDays } from './training.js';

// Ideas for the first habits (name, emoji); the list is yours after that
export const HABIT_IDEAS = [
  ['2 l Wasser', '💧'], ['Dehnen', '🧘'], ['Vitamin D', '💊'], ['10.000 Schritte', '🚶'],
  ['Kein Zucker', '🍬'], ['Vor 23 Uhr ins Bett', '🛏️'], ['Obst & Gemüse', '🥦'], ['Lesen', '📖'],
];
export const HABIT_EMOJIS = ['💧', '🧘', '💊', '🚶', '🍬', '🛏️', '🥦', '📖', '🍎', '☕', '🚭', '🍷', '🧠', '☀️', '🦷', '✅'];

// habit id → Set of the dates it was done (any tick that isn't deleted counts)
export function doneDates(ticks) {
  const map = new Map();
  for (const t of ticks) {
    if (t.deleted_at || !t.habit_id || !t.date) continue;
    if (!map.has(t.habit_id)) map.set(t.habit_id, new Set());
    map.get(t.habit_id).add(t.date);
  }
  return map;
}

// Days in a row up to today. Today not done yet doesn't break it: the day isn't over.
export function streak(dates, today) {
  if (!dates?.size) return 0;
  let day = dates.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (dates.has(day)) {
    n++;
    day = addDays(day, -1);
  }
  return n;
}

// The newest weight you entered: { value, date } or null
export function lastWeighIn(measurements) {
  let best = null;
  for (const m of measurements) {
    if (m.deleted_at || m.kind !== 'weight' || m.value == null) continue;
    if (!best || m.date > best.date || (m.date === best.date && (m.updated_at || '') > (best.updated_at || ''))) best = m;
  }
  return best ? { value: best.value, date: best.date } : null;
}
