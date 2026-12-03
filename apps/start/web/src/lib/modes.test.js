import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, inWorkHours, modeFor, move, moveTo, overrideFor, toggleHidden } from './modes.js';

const schedule = { on: true, days: [1, 2, 3, 4, 5], from: '08:00', to: '17:00' };
// 2026-12-03 is a Thursday
const thu = (hm) => new Date(`2026-12-03T${hm}:00`);
const sat = new Date('2026-12-05T10:00:00');

test('work hours: the days and the times, the end not included; off is never', () => {
  assert.equal(inWorkHours(schedule, thu('08:00')), true);
  assert.equal(inWorkHours(schedule, thu('16:59')), true);
  assert.equal(inWorkHours(schedule, thu('17:00')), false);
  assert.equal(inWorkHours(schedule, thu('07:30')), false);
  assert.equal(inWorkHours(schedule, sat), false);
  assert.equal(inWorkHours({ ...schedule, on: false }, thu('10:00')), false);
});

test('the mode: the switch for its day, else the device, else the schedule', () => {
  const at = (now, device = 'auto', override = 'none') => modeFor({ device, override, schedule, now });
  assert.equal(at(thu('10:00')), 'work');
  assert.equal(at(thu('19:00')), 'private');
  assert.equal(at(thu('10:00'), 'private'), 'private');
  assert.equal(at(sat, 'work'), 'work');
  assert.equal(at(thu('10:00'), 'auto', 'private@2026-12-03'), 'private');
  // yesterday's switch no longer counts
  assert.equal(at(thu('10:00'), 'auto', 'private@2026-12-02'), 'work');
  assert.equal(at(thu('10:00'), 'auto', 'nonsense'), 'work');
});

test('switching back to what it would be anyway leaves no override', () => {
  const ctx = { device: 'auto', schedule, now: thu('10:00') };
  assert.equal(overrideFor('private', ctx), 'private@2026-12-03');
  assert.equal(overrideFor('work', ctx), 'none');
});

const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

test('arrange: the layout order first, the rest as they came; hidden apart', () => {
  const { shown, hidden } = arrange(items, { order: ['c', 'a'], hidden: ['b'] });
  assert.deepEqual(shown.map((x) => x.id), ['c', 'a', 'd']);
  assert.deepEqual(hidden.map((x) => x.id), ['b']);
  assert.deepEqual(arrange(items).shown.map((x) => x.id), ['a', 'b', 'c', 'd']);
});

test('moving up, down, onto another, and hiding', () => {
  assert.deepEqual(move(items, {}, 'b', -1).order, ['b', 'a', 'c', 'd']);
  assert.deepEqual(move(items, {}, 'd', 1), {});
  assert.deepEqual(moveTo(items, { hidden: ['x'] }, 'a', 'c'), { hidden: ['x'], order: ['b', 'c', 'a', 'd'] });
  assert.deepEqual(toggleHidden({ hidden: ['a'] }, 'a').hidden, []);
  assert.deepEqual(toggleHidden({}, 'a').hidden, ['a']);
});
