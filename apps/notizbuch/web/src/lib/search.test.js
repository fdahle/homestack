import { test } from 'node:test';
import assert from 'node:assert/strict';
import { norm, noteComparator, noteMatches } from './search.js';

test('norm folds diacritics, case and ß → ss', () => {
  assert.equal(norm('Müller'), 'muller');
  assert.equal(norm('Straße'), 'strasse');
  assert.equal(norm('GROẞE CAFÉ'), 'grosse cafe');
  assert.equal(norm('Überprüfung'), 'uberprufung');
});

const note = (fields = {}) => ({
  id: '1',
  title: '',
  body: '',
  labels: [],
  color: '',
  created_at: '2026-01-01T10:00:00Z',
  updated_at: '2026-01-01T10:00:00Z',
  deleted_at: null,
  ...fields,
});

test('noteMatches folds accents and umlauts across title, body, labels and file names', () => {
  const n = note({ title: 'Müller Straße', body: 'Café bestellen', labels: ['Büro'], color: 'yellow' });
  assert.equal(noteMatches(n, { query: 'muller strasse' }), true);
  assert.equal(noteMatches(n, { query: 'cafe buro' }), true);
  assert.equal(noteMatches(n, { query: 'ubersicht', fileNames: ['Übersicht.pdf'] }), true);
  assert.equal(noteMatches(n, { query: 'muller fehlt' }), false);
});

test('noteMatches filters by color, attachments and checklists', () => {
  const plain = note({ title: 'Text', body: 'Hallo', color: 'blue' });
  const check = note({ title: 'Liste', body: '- [ ] Milch', color: 'green' });

  assert.equal(noteMatches(plain, { color: 'blue' }), true);
  assert.equal(noteMatches(plain, { color: 'green' }), false);
  assert.equal(noteMatches(plain, { files: true, fileNames: ['a.jpg'] }), true);
  assert.equal(noteMatches(plain, { files: true, fileNames: [] }), false);
  assert.equal(noteMatches(plain, { checks: true }), false);
  assert.equal(noteMatches(check, { checks: true }), true);
  assert.equal(noteMatches(check, { color: 'green', checks: true, files: true, fileNames: ['x.png'] }), true);
});

test('noteComparator sorts by updated, created and title (with untitled fallback)', () => {
  const a = note({ id: 'a', title: 'Zebra', created_at: '2026-01-03T00:00:00Z', updated_at: '2026-01-05T00:00:00Z' });
  const b = note({ id: 'b', title: '', body: '# Apfel', created_at: '2026-01-05T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' });
  const c = note({ id: 'c', title: '', body: '', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-06T00:00:00Z' });

  assert.deepEqual([a, b, c].sort(noteComparator('updated')).map((n) => n.id), ['c', 'a', 'b']);
  assert.deepEqual([a, b, c].sort(noteComparator('created')).map((n) => n.id), ['b', 'a', 'c']);
  assert.deepEqual([a, b, c].sort(noteComparator('title')).map((n) => n.id), ['b', 'a', 'c']);
});
