// Restoring a backup (POST /api/restore, db.js restoreBooks): what GET /api/export.json gave comes back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'regal-restore-'));
const store = await import('./db.js');
const { STATUSES } = await import('./books.js');

const exported = () => JSON.parse(JSON.stringify({ app: 'regal', exportedAt: store.now(), ...store.exportAll() }));
const restore = (data) => store.restoreBooks(data, STATUSES);
const byTitle = (title) => store.allBooks().find((b) => b.title === title);

let fromCalibre;
let own;

test('a backup comes back as it was exported', () => {
  fromCalibre = store.insertBook({ source: 'calibre', title: 'Der Schwarm', authors: ['Frank Schätzing'], calibre_id: 7, calibre_uuid: 'u-7', in_calibre: 1,
    formats: ['EPUB'], tags: ['Thriller'], cover_file: 'schwarm.jpg', cover_source: 'calibre', status: 'reading', current_page: 120, started_on: '2026-11' });
  own = store.insertBook({ title: 'Kochbuch', authors: ['Oma'], isbns: ['9783000000000'], cover_file: 'koch.jpg', cover_source: 'photo', status: 'read', rating: 8, notes: 'Seite 12!' });
  const backup = exported();

  // An empty backup: your own books go, Calibre's stay (Calibre decides about them)
  assert.deepEqual(restore({ app: 'regal' }).removedCovers, ['koch.jpg']);
  assert.deepEqual(store.allBooks().map((b) => b.title), ['Der Schwarm']);
  // Calibre's book from a fresh start: gone too, so the backup brings it back whole
  store.deleteBook(fromCalibre);

  assert.equal(restore(backup).books, 2);
  assert.deepEqual(exported().books, backup.books);
  assert.equal(byTitle('Kochbuch').id, own, 'the same id where it is free');
});

test('re-read history and format round-trip through export and restore', () => {
  store.updateBook(own, { format: 'physical', started_on: '2024-01', finished_on: '2024-02', rating: 8 });
  const r = store.startReread(own, '2026-12-04');
  assert.equal(r.book.status, 'reading');
  assert.equal(r.reads.length, 1);
  assert.equal(r.reads[0].finished_on, '2024-02');
  const backup = exported();
  assert.equal(backup.reads.length, 1);

  store.deleteBook(own);
  restore(backup);
  const restored = byTitle('Kochbuch');
  assert.equal(restored.format, 'physical');
  assert.equal(store.listReads(restored.id).length, 1);
  assert.equal(store.listReads(restored.id)[0].finished_on, '2024-02');
  // Put back original state for subsequent tests
  store.deleteRead(restored.id, store.listReads(restored.id)[0].id);
  store.updateBook(restored.id, { status: 'read', format: null, started_on: null, finished_on: null });
});

test('a Calibre book takes only your part from the backup; your own same book keeps its cover', () => {
  const backup = exported();
  store.updateBook(fromCalibre, { title: 'Der Schwarm (Neuausgabe)', formats: ['EPUB', 'PDF'], cover_file: 'neu.jpg', cover_source: 'calibre', status: 'read', current_page: 900 }, { touch: false });
  store.updateBook(own, { cover_file: 'koch2.jpg', notes: 'später geändert' });
  const extra = store.insertBook({ title: 'Nicht in der Sicherung' });
  const { removedCovers } = restore(backup);
  assert.deepEqual(removedCovers, []);
  const calibre = store.getBook(fromCalibre);
  assert.deepEqual([calibre.title, calibre.formats, calibre.cover_file], ['Der Schwarm (Neuausgabe)', ['EPUB', 'PDF'], 'neu.jpg'], 'Calibre’s part stays');
  assert.deepEqual([calibre.status, calibre.current_page], ['reading', 120], 'yours comes back');
  assert.deepEqual([store.getBook(own).notes, store.getBook(own).cover_file], ['Seite 12!', 'koch2.jpg']);
  assert.equal(store.getBook(extra), undefined, 'your own book not in the backup is gone');
});

test('a broken backup changes nothing', () => {
  const before = exported().books;
  const [book] = before;
  assert.throws(() => restore({ app: 'checkpoint', books: [] }), { code: 'not_a_backup' });
  assert.throws(() => restore({ app: 'regal', books: [{ ...book, status: 'burnt' }] }), { code: 'bad_backup', detail: 'books 1: status' });
  assert.throws(() => restore({ app: 'regal', books: [{ ...book, authors: 'Oma' }] }), { detail: 'books 1: authors' });
  assert.throws(() => restore({ app: 'regal', books: [book, book] }), { code: 'bad_backup' });
  assert.throws(() => restore({ app: 'regal', books: [{ id: 99, status: 'want' }] }), { code: 'bad_backup' }, 'no title');
  assert.deepEqual(exported().books, before);
});

test('people from Contacts and the catalog cover address come back; a restored own book is one to fetch a cover for', () => {
  const anna = [{ id: 7, name: 'Anna' }];
  store.updateBook(own, { lent_to: anna, recommended_by: [{ id: 9, name: 'Ben' }], cover_url: 'https://covers.openlibrary.org/b/id/1-L.jpg' });
  const backup = exported();
  assert.deepEqual(backup.books.find((b) => b.id === own).lent_to, anna);
  store.deleteBook(own);
  const { removedCovers } = restore(backup);
  assert.deepEqual(removedCovers, []);
  const back = byTitle('Kochbuch');
  assert.deepEqual([back.lent_to, back.recommended_by], [anna, [{ id: 9, name: 'Ben' }]]);
  assert.equal(back.cover_file, null);
  assert.deepEqual(store.booksWithoutCover().map((b) => [b.id, b.cover_url]), [[back.id, 'https://covers.openlibrary.org/b/id/1-L.jpg']]);
  // A Calibre book's people are yours too, so they come back as well
  const calibre = backup.books.find((b) => b.calibre_uuid === 'u-7');
  restore({ ...backup, books: backup.books.map((b) => (b === calibre ? { ...b, lent_to: anna } : b)) });
  assert.deepEqual(store.getBook(fromCalibre).lent_to, anna);

  const [book] = backup.books;
  assert.throws(() => restore({ app: 'regal', books: [{ ...book, lent_to: ['Anna'] }] }), { detail: 'books 1: lent_to' });
  assert.throws(() => restore({ app: 'regal', books: [{ ...book, recommended_by: [{ id: 'x', name: 'A' }] }] }), { detail: 'books 1: recommended_by' });
  assert.throws(() => restore({ app: 'regal', books: [{ ...book, cover_url: 'javascript:alert(1)' }] }), { detail: 'books 1: cover_url' });
});
