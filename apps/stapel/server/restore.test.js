// Restoring a backup (POST /api/restore, db.js restoreMarks): what GET /api/export.json gave comes back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'stapel-restore-'));
const store = await import('./db.js');

const exported = () => JSON.parse(JSON.stringify({ app: 'stapel', exportedAt: store.now(), items: store.exportRows() }));
const issue = (seriesId, number, variant = '') => store.issuesOfSeries(seriesId).find((i) => i.number === number && i.variant === variant);

let lustig;
let own;

test('a backup comes back as it was exported, series and issues made where missing', () => {
  lustig = store.upsertSeries({ gcd_id: 500, name: 'Lustiges Taschenbuch', year_began: 1967, publisher_name: 'Ehapa', language: 'de', synced_at: store.now() });
  store.syncIssues(lustig, [1, 2, 3].map((n) => ({ gcd_id: 5000 + n, position: n, number: String(n), title: `Band ${n}`, variant: '', is_variant: false })));
  store.syncIssues(lustig, [...[1, 2, 3].map((n) => ({ gcd_id: 5000 + n, position: n, number: String(n), title: `Band ${n}`, variant: '', is_variant: false })),
    { gcd_id: 5101, position: 4, number: '1', title: 'Band 1', variant: '2. Auflage', is_variant: true }]);
  own = store.upsertSeries({ name: 'Eigenes Heft', year_began: null });
  store.addCustomIssues(own, [{ number: '1' }, { number: '2' }]);
  store.setStatus([issue(lustig, '1').id, issue(lustig, '1', '2. Auflage').id], { owned: true });
  store.setStatus([issue(lustig, '2').id], { read: true, wanted: true });
  store.setPersonal(issue(lustig, '1').id, { rating: 4, notes: 'Klassiker' });
  store.setStatus([issue(own, '2').id], { owned: true, read: true });
  const backup = exported();
  assert.equal(backup.items.length, 4);

  // From scratch: nothing here, everything made again
  store.deleteSeries(lustig);
  store.deleteSeries(own);
  const result = store.restoreMarks(backup);
  assert.deepEqual(result, { items: 4, series: 2, issues: 4 });
  assert.deepEqual(exported().items, backup.items);
  const made = store.seriesByGcd(500);
  assert.equal(made.synced_at, null, 'the background sync fetches the rest of the series');
  assert.ok(made.collected_at, 'in the collection');
});

test('over what is here: marks not in the backup go, the issues stay', () => {
  const backup = exported();
  const series = store.seriesByGcd(500).id;
  store.syncIssues(series, [1, 2, 3].map((n) => ({ gcd_id: 5000 + n, position: n, number: String(n), title: `Band ${n}`, variant: '', is_variant: false })));
  store.setStatus([issue(series, '3').id], { owned: true });
  const result = store.restoreMarks(backup);
  assert.deepEqual([result.series, result.issues], [0, 0]);
  assert.equal(issue(series, '3').owned_at, null);
  assert.deepEqual(exported().items, backup.items);
});

test('a broken backup changes nothing', () => {
  const before = exported();
  const [item] = before.items;
  assert.throws(() => store.restoreMarks({ app: 'regal', items: [] }), { code: 'not_a_backup' });
  assert.throws(() => store.restoreMarks({ app: 'stapel', items: [{ ...item, rating: 9 }] }), { code: 'bad_backup', detail: 'items 1: rating' });
  assert.throws(() => store.restoreMarks({ app: 'stapel', items: [item, { ...item, series: '' }] }), { detail: 'items 2: series' });
  assert.throws(() => store.restoreMarks({ app: 'stapel', items: [{ ...item, owned_at: 'gestern' }] }), { detail: 'items 1: owned_at' });
  assert.deepEqual(exported().items, before.items);
});
