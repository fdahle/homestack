import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, addSet, bySport, exerciseNames, formatMinutes, formatSets, groupByWeek, lastTime,
  lastWorkoutSets, parseNumber, sessionDefaults, setsByExercise, sportOrder, strengthSeries,
  trainingStreak, weekNumber, weekStart,
} from './training.js';

test('weeks start on Monday and have ISO numbers', () => {
  assert.equal(weekStart('2026-11-30'), '2026-11-30'); // a Monday
  assert.equal(weekStart('2026-12-06'), '2026-11-30'); // the Sunday after
  assert.equal(weekStart('2026-11-29'), '2026-11-23');
  assert.equal(addDays('2026-03-28', 2), '2026-03-30'); // across the summer-time switch
  assert.equal(weekNumber('2026-11-30'), 49);
  assert.equal(weekNumber('2027-01-01'), 53); // 2026 has 53 weeks
  assert.equal(weekNumber('2025-12-29'), 1);
});

const s = (id, date, extra = {}) => ({ id, date, time: null, sport_id: 'run', minutes: 30, effort: null, sets: [], created_at: `${date}T10:00:00Z`, ...extra });

test('sessions group by week, newest first, with their minutes', () => {
  const weeks = groupByWeek([s('a', '2026-11-24'), s('b', '2026-12-01', { minutes: 45 }), s('c', '2026-11-30', { minutes: null })]);
  assert.deepEqual(weeks.map((w) => [w.start, w.sessions.map((x) => x.id), w.minutes]), [
    ['2026-11-30', ['b', 'c'], 45],
    ['2026-11-23', ['a'], 30],
  ]);
  assert.deepEqual(bySport([s('a', '2026-11-24'), s('b', '2026-11-25', { sport_id: 'gym', minutes: 60 })]).map((e) => e.sport_id), ['gym', 'run']);
});

test('sports most used lately come first; a new session copies the last one', () => {
  const sports = [{ id: 'run', name: 'Laufen', position: 1 }, { id: 'gym', name: 'Gym', position: 2 }, { id: 'yoga', name: 'Yoga', position: 0 }];
  const sessions = [s('a', '2026-11-20', { sport_id: 'gym' }), s('b', '2026-11-21', { sport_id: 'gym' }), s('c', '2026-11-22'), s('d', '2026-01-01', { sport_id: 'yoga' })];
  assert.deepEqual(sportOrder(sports, sessions, '2026-11-30').map((x) => x.id), ['gym', 'run', 'yoga']);
  assert.deepEqual(sessionDefaults([s('a', '2026-11-20', { minutes: 40, effort: 3 }), s('b', '2026-11-25', { minutes: 50, effort: 4 })], 'run'), { minutes: 50, effort: 4 });
  assert.deepEqual(sessionDefaults([], 'run'), { minutes: null, effort: null });
});

test('minutes read as hours and minutes', () => {
  assert.equal(formatMinutes(45), '45 min');
  assert.equal(formatMinutes(60), '1 h');
  assert.equal(formatMinutes(95), '1 h 35 min');
  assert.equal(formatMinutes(null), '');
});

test('sets group by exercise; a new set goes after its exercise', () => {
  const sets = [{ exercise: 'Bankdrücken', reps: 8, weight: 60 }, { exercise: 'Kniebeugen', reps: 5, weight: 80 }, { exercise: 'bankdrücken ', reps: 6, weight: 62.5 }];
  const blocks = setsByExercise(sets);
  assert.deepEqual(blocks.map((b) => [b.exercise, b.sets.map((x) => x.index)]), [['Bankdrücken', [0, 2]], ['Kniebeugen', [1]]]);
  const more = addSet([{ exercise: 'A', reps: 1, weight: null }, { exercise: 'B', reps: 2, weight: null }], 'A', { reps: 3 });
  assert.deepEqual(more.map((x) => [x.exercise, x.reps]), [['A', 1], ['A', 3], ['B', 2]]);
  assert.deepEqual(addSet([], 'C', {}), [{ exercise: 'C', reps: null, weight: null }]);
});

test('last time is the session before with that exercise', () => {
  const sessions = [
    s('old', '2026-11-10', { sets: [{ exercise: 'Kniebeugen', reps: 5, weight: 75 }] }),
    s('prev', '2026-11-17', { sets: [{ exercise: 'kniebeugen', reps: 5, weight: 80 }, { exercise: 'Rudern', reps: 10, weight: 40 }] }),
    s('now', '2026-11-24', { sets: [] }),
    s('later', '2026-11-28', { sets: [{ exercise: 'Kniebeugen', reps: 5, weight: 85 }] }),
  ];
  assert.deepEqual(lastTime(sessions, 'Kniebeugen', sessions[2]), { date: '2026-11-17', sets: [{ exercise: 'kniebeugen', reps: 5, weight: 80 }] });
  assert.equal(lastTime(sessions, 'Kreuzheben', sessions[2]), null);
  assert.equal(lastTime(sessions, 'Kniebeugen', sessions[0]), null);
  assert.deepEqual(exerciseNames(sessions), ['Kniebeugen', 'Rudern']);
});

test('sets read short', () => {
  assert.equal(formatSets([{ reps: 8, weight: 60 }, { reps: 8, weight: 60 }, { reps: 8, weight: 60 }]), '3 × 8 × 60 kg');
  assert.equal(formatSets([{ reps: 8, weight: 60 }, { reps: 6, weight: 62.5 }], (n) => String(n).replace('.', ',')), '8 × 60 · 6 × 62,5 kg');
  assert.equal(formatSets([{ reps: 12, weight: null }, { reps: 10, weight: null }]), '12 · 10');
  assert.equal(formatSets([]), '');
});

test('numbers with a comma', () => {
  assert.equal(parseNumber('62,5'), 62.5);
  assert.equal(parseNumber(' '), null);
  assert.equal(parseNumber('x'), undefined);
  assert.equal(parseNumber('-1'), undefined);
  assert.equal(parseNumber('7.25', { digits: 0 }), 7);
});

test('lastWorkoutSets copies the previous session with sets (preferring the same sport)', () => {
  const sessions = [
    s('g1', '2026-11-20', { sport_id: 'gym', sets: [{ exercise: 'Kniebeugen', reps: 5, weight: 80 }, { exercise: 'Rudern', reps: 10, weight: 40 }] }),
    s('r1', '2026-11-22', { sport_id: 'run', sets: [] }),
    s('g2', '2026-11-25', { sport_id: 'gym', sets: [] }),
  ];
  const prev = lastWorkoutSets(sessions, sessions[2]);
  assert.equal(prev.date, '2026-11-20');
  assert.deepEqual(prev.exercises, ['Kniebeugen', 'Rudern']);
  assert.equal(prev.sets.length, 2);
  assert.equal(lastWorkoutSets(sessions, sessions[0]), null);
});

test('strengthSeries tracks best estimated 1RM per session in chronological order', () => {
  const sessions = [
    s('a', '2026-11-10', { sets: [{ exercise: 'Bankdrücken', reps: 8, weight: 60 }, { exercise: 'Bankdrücken', reps: 5, weight: 70 }] }),
    s('b', '2026-11-20', { sets: [{ exercise: 'bankdrücken', reps: 1, weight: 85 }] }),
    s('c', '2026-11-25', { sets: [{ exercise: 'Bankdrücken', reps: 10, weight: null }] }), // bodyweight only: skipped
  ];
  const pts = strengthSeries(sessions, 'Bankdrücken');
  assert.deepEqual(pts, [
    { date: '2026-11-10', weight: 70, reps: 5, e1rm: 81.7 },
    { date: '2026-11-20', weight: 85, reps: 1, e1rm: 85 },
  ]);
});

test('trainingStreak counts consecutive weeks with >= target sessions without breaking on rest days', () => {
  const sessions = [
    s('1', '2026-11-10'), s('2', '2026-11-13'), // week of Nov 9 (2)
    s('3', '2026-11-17'), s('4', '2026-11-20'), // week of Nov 16 (2)
    s('5', '2026-11-24'), s('6', '2026-11-27'), // week of Nov 23 (2)
    s('7', '2026-12-01'), // week of Nov 30 (1 so far)
  ];
  // Still running week with 1 session doesn't break the 3-week streak
  assert.deepEqual(trainingStreak(sessions, '2026-12-03', 2), { weeks: 3, current: 1, target: 2 });
  // Once a 2nd session happens this week, the streak becomes 4
  assert.deepEqual(trainingStreak([...sessions, s('8', '2026-12-03')], '2026-12-03', 2), { weeks: 4, current: 2, target: 2 });
});
