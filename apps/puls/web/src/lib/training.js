// The training side of Puls as plain functions (no Vue, tested in training.test.js): weeks,
// the order of your sports, a session's defaults, and gym sets grouped by exercise with
// what you did last time.

export const EFFORTS = [1, 2, 3, 4, 5];

// Sports to start with when the list is still empty (name, emoji); the list is yours after that
export const SPORT_IDEAS = [
  ['Laufen', '🏃'], ['Radfahren', '🚴'], ['Gym', '🏋️'], ['Schwimmen', '🏊'],
  ['Bouldern', '🧗'], ['Yoga', '🧘'], ['Wandern', '🥾'], ['Fußball', '⚽'],
];
export const SPORT_EMOJIS = ['🏃', '🚴', '🏋️', '🏊', '🧗', '🧘', '🥾', '⚽', '🎾', '🏸', '🏓', '⛷️', '🚣', '🤸', '🥊', '🏀', '🏐', '⛸️', '🛹', '💪'];

// Dates as 'YYYY-MM-DD', counted in UTC so a summer-time switch can't shift a day
const toUtc = (iso) => new Date(`${iso}T00:00:00Z`);
const fromUtc = (d) => d.toISOString().slice(0, 10);
export function addDays(iso, days) {
  const d = toUtc(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtc(d);
}

// The Monday a date's week starts on
export function weekStart(iso) {
  const d = toUtc(iso);
  return addDays(iso, -((d.getUTCDay() + 6) % 7));
}

// The ISO week number (KW)
export function weekNumber(iso) {
  const d = toUtc(iso);
  d.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7)); // the week's Thursday
  const jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d - jan4) / 86_400_000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
}

// Newest first: by date, then time, then when it was written down
export const bySessionTime = (a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || '')
  || (b.created_at || '').localeCompare(a.created_at || '');

// Sessions by week, newest week first: [{ start, end, sessions, minutes }]
export function groupByWeek(sessions) {
  const weeks = new Map();
  for (const s of [...sessions].sort(bySessionTime)) {
    const start = weekStart(s.date);
    if (!weeks.has(start)) weeks.set(start, { start, end: addDays(start, 6), sessions: [], minutes: 0 });
    const w = weeks.get(start);
    w.sessions.push(s);
    w.minutes += s.minutes || 0;
  }
  return [...weeks.values()];
}

// Per sport within some sessions: [{ sport_id, count, minutes }], most minutes first
export function bySport(sessions) {
  const map = new Map();
  for (const s of sessions) {
    const e = map.get(s.sport_id) || { sport_id: s.sport_id, count: 0, minutes: 0 };
    e.count++;
    e.minutes += s.minutes || 0;
    map.set(s.sport_id, e);
  }
  return [...map.values()].sort((a, b) => b.minutes - a.minutes || b.count - a.count);
}

// Your sports in the order to offer them: used most in the last 90 days first, then the rest
// as you placed them
export function sportOrder(sports, sessions, today) {
  const since = addDays(today, -90);
  const uses = new Map();
  for (const s of sessions) if (s.date >= since) uses.set(s.sport_id, (uses.get(s.sport_id) || 0) + 1);
  return [...sports].sort((a, b) => (uses.get(b.id) || 0) - (uses.get(a.id) || 0)
    || a.position - b.position || a.name.localeCompare(b.name));
}

// A new session of a sport starts like the last one: its minutes and effort
export function sessionDefaults(sessions, sportId) {
  const last = sessions.filter((s) => s.sport_id === sportId).sort(bySessionTime)[0];
  return { minutes: last?.minutes ?? null, effort: last?.effort ?? null };
}

// "1 h 15 min", "45 min"
export function formatMinutes(minutes) {
  if (minutes == null) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// --- gym sets: a flat list [{ exercise, reps, weight }] shown as one block per exercise ---

export const exerciseKey = (name) => String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();

// [{ exercise, sets: [{ reps, weight, index }] }] in the order the exercises came first;
// index is the set's place in the flat list
export function setsByExercise(sets) {
  const blocks = new Map();
  sets.forEach((s, index) => {
    const key = exerciseKey(s.exercise);
    if (!blocks.has(key)) blocks.set(key, { exercise: s.exercise, sets: [] });
    blocks.get(key).sets.push({ reps: s.reps, weight: s.weight, index });
  });
  return [...blocks.values()];
}

// A set added to an exercise goes after its last set, so the flat list stays grouped
export function addSet(sets, exercise, set) {
  const key = exerciseKey(exercise);
  let at = -1;
  sets.forEach((s, i) => { if (exerciseKey(s.exercise) === key) at = i; });
  const next = [...sets];
  next.splice(at === -1 ? next.length : at + 1, 0, { exercise, reps: set.reps ?? null, weight: set.weight ?? null });
  return next;
}

// The sets of an exercise in the session before this one that had it (or null)
export function lastTime(sessions, exercise, session) {
  const key = exerciseKey(exercise);
  const earlier = sessions
    .filter((s) => s.id !== session.id && bySessionTime(s, session) > 0 && s.sets?.some((x) => exerciseKey(x.exercise) === key))
    .sort(bySessionTime)[0];
  if (!earlier) return null;
  return { date: earlier.date, sets: earlier.sets.filter((x) => exerciseKey(x.exercise) === key) };
}

// The whole workout's sets from the previous session of the same sport (or any earlier session with sets)
export function lastWorkoutSets(sessions, session) {
  const earlier = sessions
    .filter((s) => s.id !== session.id && bySessionTime(s, session) > 0 && s.sets?.length)
    .sort(bySessionTime);
  const prev = earlier.find((s) => s.sport_id === session.sport_id) || earlier[0];
  if (!prev) return null;
  return {
    date: prev.date,
    exercises: setsByExercise(prev.sets).map((b) => b.exercise),
    sets: prev.sets.map((s) => ({ exercise: s.exercise, reps: s.reps ?? null, weight: s.weight ?? null })),
  };
}

// Strength over time for one exercise: one point per session (oldest first), using the best set's
// estimated 1RM (Epley: weight × (1 + reps/30), capped at 20 reps so high-rep sets don't skew)
export function strengthSeries(sessions, exercise) {
  const key = exerciseKey(exercise);
  const points = [];
  for (const s of [...sessions].sort((a, b) => bySessionTime(b, a))) {
    const sets = (s.sets || []).filter((x) => exerciseKey(x.exercise) === key && x.weight > 0);
    if (!sets.length) continue;
    let best = null;
    for (const x of sets) {
      const reps = x.reps > 0 ? x.reps : 1;
      const e1rm = reps === 1 ? x.weight : Math.round(x.weight * (1 + Math.min(reps, 20) / 30) * 10) / 10;
      if (!best || e1rm > best.e1rm || (e1rm === best.e1rm && x.weight > best.weight)) {
        best = { date: s.date, weight: x.weight, reps: x.reps ?? null, e1rm };
      }
    }
    if (best) points.push(best);
  }
  return points;
}

// Consecutive weeks with at least `target` sessions (a rest day never breaks it; the current week
// still running doesn't break it either — if it already reached `target`, it counts too)
export function trainingStreak(sessions, today, target = 2) {
  const min = Math.max(1, Number(target) || 2);
  const counts = new Map();
  for (const s of sessions) {
    if (s.deleted_at || !s.date || s.date > today) continue;
    const w = weekStart(s.date);
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  const thisWeek = weekStart(today);
  const current = counts.get(thisWeek) || 0;
  let w = current >= min ? thisWeek : addDays(thisWeek, -7);
  let weeks = 0;
  while ((counts.get(w) || 0) >= min) {
    weeks++;
    w = addDays(w, -7);
  }
  return { weeks, current, target: min };
}

// "3 × 8 × 60 kg" when every set was the same, else "8 × 60 · 8 × 62,5 · 6 × 65 kg"
export function formatSets(sets, format = (n) => String(n)) {
  const one = (s) => [s.reps ?? '–', s.weight != null ? format(s.weight) : null].filter((x) => x != null).join(' × ');
  if (!sets.length) return '';
  const unit = sets.some((s) => s.weight != null) ? ' kg' : '';
  const same = sets.every((s) => s.reps === sets[0].reps && s.weight === sets[0].weight);
  if (same && sets.length > 1) return `${sets.length} × ${one(sets[0])}${unit}`;
  return `${sets.map(one).join(' · ')}${unit}`;
}

// Every exercise you've done, most often first (for suggestions)
export function exerciseNames(sessions) {
  const counts = new Map();
  for (const s of sessions) {
    for (const x of s.sets || []) {
      const key = exerciseKey(x.exercise);
      if (!key) continue;
      const e = counts.get(key) || { name: x.exercise.trim(), count: 0 };
      e.count++;
      counts.set(key, e);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).map((e) => e.name);
}

// A number typed with a comma or a point ("62,5"); empty is null, nonsense is undefined
export function parseNumber(value, { min = 0, max = Infinity, digits = 1 } = {}) {
  const text = String(value ?? '').trim().replace(',', '.');
  if (!text) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n < min || n > max) return undefined;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
