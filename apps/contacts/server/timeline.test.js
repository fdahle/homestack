import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'contacts-timeline-'));
const { createEvent, pastPlans, timeline, upcoming } = await import('./db.js');

test('the timeline holds what happened; a plan cancelled ahead of time joins it on its day', () => {
  const today = '2026-11-13';
  const add = (title, status, date, extra = {}) => createEvent({ title, kind: 'meet', status, date, ...extra }, []);
  add('done', 'done', '2026-11-01');
  add('passed plan', 'planned', '2026-11-10');
  add('ongoing trip', 'planned', '2026-11-12', { kind: 'trip', end_date: '2026-11-15' });
  add('cancelled before', 'cancelled', '2026-11-05');
  add('cancelled today', 'cancelled', today);
  add('cancelled ahead', 'cancelled', '2026-12-24');
  add('coming up', 'planned', '2026-11-20');
  add('idea', 'idea', null);

  assert.deepEqual(timeline({ today }).map((e) => e.title), ['cancelled today', 'passed plan', 'cancelled before', 'done']);
  assert.deepEqual(upcoming(today).map((e) => e.title), ['ongoing trip', 'coming up']);
  assert.deepEqual(pastPlans(today).map((e) => e.title), ['passed plan']);
  assert.ok(timeline({ today: '2026-11-16' }).some((e) => e.title === 'ongoing trip'));
  assert.ok(timeline({ today: '2026-12-24' }).some((e) => e.title === 'cancelled ahead'));
});

test('timeline search folds umlauts and ß', () => {
  createEvent({ title: 'Kaffee in München', kind: 'meet', status: 'done', date: '2026-10-01', place: 'Schloßstraße' }, []);
  assert.equal(timeline({ today: '2026-11-13', q: 'munchen' }).length, 1);
  assert.equal(timeline({ today: '2026-11-13', q: 'schlossstrasse' }).length, 1);
});
