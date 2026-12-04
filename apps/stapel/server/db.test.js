// Pure unit tests for db.js: full in-app search, paused series in missing gaps, and prev/next issue navigation.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'stapel-db-'));
process.env.DATA_DIR = dataDir;
const store = await import('./db.js');

after(() => {
  store.db.close();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // Windows may briefly hold the handle
  }
});

test('paused series are excluded from missingIssues and restored when resumed', () => {
  const active = store.upsertSeries({ name: 'Asterix', year_began: 1968 });
  const longRun = store.upsertSeries({ name: 'Lustiges Taschenbuch', year_began: 1967 });
  store.setCollected(active, true);
  store.setCollected(longRun, true);
  const [a1] = store.addCustomIssues(active, [{ number: '1' }, { number: '2' }]);
  const [l1] = store.addCustomIssues(longRun, [{ number: '1' }, { number: '2' }, { number: '3' }]);
  store.setStatus([a1, l1], { owned: true });

  assert.deepEqual(
    store.missingIssues().map((m) => `${m.series_name} #${m.number}`),
    ['Asterix #2', 'Lustiges Taschenbuch #2', 'Lustiges Taschenbuch #3'],
  );

  store.setPaused(longRun, true);
  assert.deepEqual(
    store.missingIssues().map((m) => `${m.series_name} #${m.number}`),
    ['Asterix #2'],
  );
  assert.equal(store.getSeries(longRun).paused, 1);

  store.setPaused(longRun, false);
  assert.equal(store.missingIssues().length, 3);
  assert.equal(store.getSeries(longRun).paused, 0);
});

test('adjacentIssues returns previous and next issue numbers while skipping variants', () => {
  const s = store.upsertSeries({ name: 'Tim und Struppi', year_began: 1967 });
  store.setCollected(s, true);
  const [i1, i1v, i2, i3] = store.addCustomIssues(s, [
    { number: '1', title: 'Im Land der Sowjets' },
    { number: '1', title: 'Im Land der Sowjets', variant: '2. Auflage' },
    { number: '2', title: 'Im Kongo' },
    { number: '3', title: 'In Amerika' },
  ]);

  assert.deepEqual(store.adjacentIssues(store.getIssue(i1)), {
    prev: null,
    next: { id: i2, number: '2', title: 'Im Kongo' },
  });
  assert.deepEqual(store.adjacentIssues(store.getIssue(i1v)), {
    prev: null,
    next: { id: i2, number: '2', title: 'Im Kongo' },
  });
  assert.deepEqual(store.adjacentIssues(store.getIssue(i2)), {
    prev: { id: i1, number: '1', title: 'Im Land der Sowjets' },
    next: { id: i3, number: '3', title: 'In Amerika' },
  });
  assert.deepEqual(store.adjacentIssues(store.getIssue(i3)), {
    prev: { id: i2, number: '2', title: 'Im Kongo' },
    next: null,
  });
});

test('full search matches series, titles, creators, notes, and series+number with accent/umlaut folding', () => {
  const s = store.upsertSeries({ name: 'Café Straße', publisher_name: 'Müllers Verlag', year_began: 1995 });
  store.setCollected(s, true);
  const [i1, i2] = store.addCustomIssues(s, [
    { number: '12', title: 'Die Rückkehr des Königs' },
    { number: '13', title: 'Ohne Treffer' },
  ]);
  store.updateIssueInfo(i1, { credits: JSON.stringify({ script: ['René Goscinny'], art: ['Albert Uderzo'] }) });
  store.setPersonal(i2, { notes: 'Signiert in Köln auf der Börse' });

  // Series name with umlaut/accent/ß folding
  assert.equal(store.searchCollection('cafe strasse', 30, { full: true }).hits[0].id, `series-${s}`);
  // Series publisher
  assert.equal(store.searchCollection('mullers', 30, { full: true }).hits[0].id, `series-${s}`);
  // Issue title with umlaut folding
  assert.equal(store.searchCollection('ruckkehr', 30, { full: true }).hits[0].id, `issue-${i1}`);
  // Issue creator with accent folding
  const creatorHit = store.searchCollection('rene', 30, { full: true }).hits[0];
  assert.equal(creatorHit.id, `issue-${i1}`);
  assert.equal(creatorHit.match, 'René Goscinny');
  // Issue personal notes with umlaut folding
  const noteHit = store.searchCollection('koln', 30, { full: true }).hits[0];
  assert.equal(noteHit.id, `issue-${i2}`);
  assert.match(noteHit.match, /Köln/);
  // Series + number jump
  const numHit = store.searchCollection('cafe strasse 12', 30, { full: true }).hits[0];
  assert.equal(numHit.id, `issue-${i1}`);

  // Default Start link search behavior stays unchanged (number/creator/notes don't match)
  assert.deepEqual(store.searchCollection('koln'), { hits: [], more: 0 });
  assert.deepEqual(store.searchCollection('rene'), { hits: [], more: 0 });
});

test('readingStats counts each number once, in the month it was first read', () => {
  const s = store.upsertSeries({ name: 'Yakari', year_began: 1977 });
  store.setCollected(s, true);
  const [y1, y1v, y2, y3] = store.addCustomIssues(s, [{ number: '1' }, { number: '1', variant: 'Neuauflage' }, { number: '2' }, { number: '3' }]);
  const readAt = store.db.prepare('UPDATE issues SET read_at = ? WHERE id = ?');
  readAt.run('2026-11-20T10:00:00.000Z', y1);
  readAt.run('2026-12-02T10:00:00.000Z', y1v); // the same number again: not counted twice
  readAt.run('2026-12-03T10:00:00.000Z', y2);
  readAt.run('2025-12-24T10:00:00.000Z', y3); // last year, outside the 12 months

  const stats = store.readingStats(new Date('2026-12-04T12:00:00Z'));
  assert.equal(stats.thisMonth, 1);
  assert.equal(stats.thisYear, 2);
  assert.equal(stats.months.length, 12);
  assert.deepEqual(stats.months[0], { month: '2026-01', n: 0 });
  assert.deepEqual(stats.months.slice(-2), [{ month: '2026-11', n: 1 }, { month: '2026-12', n: 1 }]);
});
