import { test } from 'node:test';
import assert from 'node:assert/strict';
// The page's side of "Heute" (web/src/today.js), tested here so npm test runs it
import { cardFor } from '../web/src/today.js';

test('a Regal book with chapters but no chapter yet shows the percent, not a raw placeholder', () => {
  const books = [
    { id: 1, title: 'A', authors: ['X'], progress: { percent: 40, chapters: 12 } },
    { id: 2, title: 'B', authors: ['Y'], progress: { percent: 50, chapter: 6, chapters: 12 } },
  ];
  const card = cardFor({ app: 'regal', data: { books } }, 'https://books.example.org', '2026-11-30');
  assert.equal(card.rows[0].detail, 'X · 40 %');
  assert.equal(card.rows[1].detail, 'Y · Kapitel 6 von 12');
  assert.ok(card.rows.every((r) => !r.detail.includes('{')));
});

test('without the app\'s address the rows have no links', () => {
  const card = cardFor({ app: 'regal', data: { books: [{ id: 1, title: 'A', path: '/books/1', cover: '/covers/1.jpg' }] } }, null, '2026-11-30');
  assert.equal(card.rows[0].href, null);
  assert.equal(card.rows[0].image, null);
});

test('an unreachable app has no card rows', () => {
  assert.deepEqual(cardFor({ app: 'todo', error: 'unreachable' }, null, '2026-11-30'), { rows: [] });
});
