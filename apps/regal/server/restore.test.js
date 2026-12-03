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
