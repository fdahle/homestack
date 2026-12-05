import express from 'express';
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as store from './db.js';
import { createAuth } from './kit/auth.js';
import { bigJson, createApp, errorHandler, mountAccount, route, serveFrontend, servePrivateFiles, toId as id } from './kit/http.js';
import { BadRequest, cleanBookInput, datesForStatusChange, datesInOrder, FORMATS, STATUSES } from './books.js';
import { bookDetails, CatalogError, fetchImage, GOOGLE_KEY_SET, search, thumbUrl } from './catalog.js';
import { CALIBRE_LIBRARY, CALIBRE_SYNC_HOURS, CALIBRE_WEB_URL, defaultStatus, lastSync, syncCalibre, syncRunning } from './sync.js';
import * as reader from './reader.js';
import { gemini, GeminiError, geminiPrices } from './gemini.js';
import { EpubError } from './epub.js';
import { mountLinkApi } from './link.js';
import { readExport } from './imports.js';
import { askLink, linkTarget } from './kit/links.js';

const PORT = Number(process.env.PORT || 3072);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

// A backup to put back may be big: up to 50 MB, read only after the login check
const app = createApp({ bigBodies: ['/api/restore', '/api/import'] });
const auth = createAuth({ users: store.users, cookie: 'regal_session' });

// Start asks for what you're reading, searches the books and sets the page (link.js); before the
// login, the token is the key
mountLinkApi(app, {
  books: store.readingNow,
  search: store.searchBooks,
  setPage: (bookId, page) => {
    const book = store.setReadingPage(bookId, page);
    if (book) reader.pageChanged(bookId);
    return book;
  },
});

// Login, logout, /api/me; everything under /api and /covers after this needs a login
mountAccount(app, { auth, users: store.users, protect: ['/api', '/covers'] });

// --- people from Contacts, for "Verliehen an" and "Empfohlen von" (CONTACTS_URL, CONTACTS_LINK_TOKEN) ---

// → { people: [{ id, name, nickname, archived }] }, or { people: null } when Contacts isn't set
// up. Kept for a few minutes; when Contacts can't be reached, the last list (stale: true).
const peopleApp = linkTarget('CONTACTS', 'Contacts');
let people = null;
let peopleAt = 0;
app.get('/api/people', route(async (req, res) => {
  if (!peopleApp.enabled) return res.json({ people: null });
  if (!people || Date.now() - peopleAt > 5 * 60_000) {
    try {
      const data = await askLink(peopleApp, '/api/link/people');
      people = (Array.isArray(data.people) ? data.people : []).map((p) => ({ id: p.id, name: p.name, nickname: p.nickname || null, archived: Boolean(p.archived) }));
      peopleAt = Date.now();
    } catch (err) {
      console.warn(`Contacts: ${err.message}`);
      if (!people) return res.status(502).json({ error: 'link_failed' });
      return res.json({ people, stale: true });
    }
  }
  res.json({ people });
}));

// --- settings ---

const readingGoal = () => Number(store.users.getSetting('reading_goal')) || null;
// Calibre books you deleted in Regal: the sync leaves them out from then on
const ignoredUuids = () => store.getJsonSetting('calibre_ignored', []);

function settings() {
  return {
    google: GOOGLE_KEY_SET,
    statuses: STATUSES,
    readingGoal: readingGoal(),
    calibre: {
      configured: Boolean(CALIBRE_LIBRARY),
      webUrl: CALIBRE_WEB_URL || null,
      syncHours: CALIBRE_SYNC_HOURS,
      defaultStatus: defaultStatus(),
      ignored: ignoredUuids().length,
      last: lastSync(),
      running: syncRunning(),
    },
    reader: {
      configured: gemini.configured,
      model: gemini.model,
      embedModel: gemini.embedModel,
      prices: geminiPrices(),
      batch: reader.batchMode(),
      books: reader.readerBooks(),
    },
  };
}

app.get('/api/settings', (req, res) => res.json(settings()));

app.patch('/api/settings', (req, res) => {
  const { calibreDefaultStatus, readingGoal: goal, calibreIgnored } = req.body;
  if (calibreDefaultStatus !== undefined) {
    if (!STATUSES.includes(calibreDefaultStatus)) throw new BadRequest('bad_status');
    store.users.setSetting('calibre_default_status', calibreDefaultStatus);
  }
  if (goal !== undefined) {
    const n = goal === null || goal === '' ? 0 : Number(goal);
    if (!Number.isInteger(n) || n < 0 || n > 1000) throw new BadRequest('bad_goal');
    store.users.setSetting('reading_goal', n);
  }
  // Only clearing the list: deleted Calibre books come back with the next sync
  if (calibreIgnored !== undefined) store.setJsonSetting('calibre_ignored', []);
  res.json(settings());
});

app.post('/api/calibre/sync', route(async (req, res) => {
  if (!CALIBRE_LIBRARY) return res.status(400).json({ error: 'calibre_not_configured' });
  await runSync();
  res.json(settings());
}));

const runSync = () => syncCalibre({ ignored: new Set(ignoredUuids()) });

// A backup put back (db.js, restoreBooks). With Calibre set up, a sync follows in the background:
// it links the Calibre books the backup brought back and gives them their covers.
app.post('/api/restore', bigJson('50mb'), route(async (req, res) => {
  const { books, reads, removedCovers } = store.restoreBooks(req.body, STATUSES, FORMATS);
  await Promise.all(removedCovers.map(removeCover));
  res.json({ books, reads });
  if (CALIBRE_LIBRARY) runSync().catch((err) => console.warn(`Calibre sync after a restore: ${err.message}`));
  fetchMissingCovers().catch((err) => console.warn(`Covers after a restore: ${err.message}`));
}));

// --- import from Goodreads or The StoryGraph (imports.js) ---

// POST /api/import { text: the CSV file } → { source, added, skipped, total }. A book already in
// Regal (one of its ISBNs, or the same title and first author) is left out; the others come in as
// your own books, with your status, rating, dates, format, shelves as tags, review as notes and
// the earlier reads. Their covers come from Open Library afterwards, by ISBN.
const sameBookKey = (title, authors) => `${store.fold(title).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}|${store.fold(authors?.[0] || '')}`;
app.post('/api/import', bigJson('20mb'), route(async (req, res) => {
  if (typeof req.body?.text !== 'string' || !req.body.text.trim()) throw new BadRequest('bad_file');
  let parsed;
  try {
    parsed = readExport(req.body.text);
  } catch (err) {
    if (err.code === 'bad_file') throw new BadRequest('bad_file');
    throw err;
  }
  const inLibrary = store.libraryIndex();
  const known = new Set(store.listBooks().map((b) => sameBookKey(b.title, b.authors)));
  let added = 0;
  const skipped = [];
  store.transaction(() => {
    for (const entry of parsed.books) {
      let fields;
      try {
        fields = cleanBookInput(entry);
      } catch {
        skipped.push(entry.title);
        continue;
      }
      const key = sameBookKey(fields.title, fields.authors);
      if (!fields.title || known.has(key) || (fields.isbns?.length && inLibrary(fields))) {
        skipped.push(entry.title);
        continue;
      }
      if (!datesInOrder(fields.started_on, fields.finished_on)) fields.started_on = null;
      const coverUrl = fields.isbns?.[0] ? openLibraryCover(fields.isbns[0]) : null;
      const bookId = store.insertBook({ ...fields, source: 'manual', cover_url: coverUrl });
      for (const read of entry.reads || []) {
        const ok = datesInOrder(read.startedOn, read.finishedOn);
        store.insertRead(bookId, { started_on: ok ? read.startedOn : null, finished_on: read.finishedOn });
      }
      known.add(key);
      added++;
    }
  });
  res.json({ source: parsed.source, added, skipped: skipped.length, skippedTitles: skipped.slice(0, 50), total: parsed.books.length });
  if (added) fetchMissingCovers().catch((err) => console.warn(`Covers after an import: ${err.message}`));
}));

// --- covers ---

async function saveCover(bookId, buffer) {
  const file = `${bookId}-${randomBytes(6).toString('hex')}.jpg`;
  await writeFile(join(store.COVER_DIR, file), buffer);
  return file;
}

async function removeCover(file) {
  if (file) await unlink(join(store.COVER_DIR, file)).catch(() => {});
}

// Downloads the catalog's cover of a book, unless it has your photo or Calibre's cover
async function fetchCatalogCover(bookId) {
  const book = store.getBook(bookId);
  if (!book?.cover_url || book.cover_source === 'photo' || book.cover_source === 'calibre') return;
  let file;
  try {
    file = await saveCover(bookId, await fetchImage(book.cover_url));
  } catch (err) {
    console.warn(`Cover for book ${bookId}: ${err.message}`);
    return;
  }
  // Asked again after the download: a photo, Calibre's cover or the book gone meanwhile wins
  const current = store.getBook(bookId);
  if (!current || current.cover_source === 'photo' || current.cover_source === 'calibre' || current.cover_url !== book.cover_url) return removeCover(file);
  store.updateBook(bookId, { cover_file: file, cover_source: 'catalog' }, { touch: false });
  await removeCover(current.cover_file);
}

const openLibraryCover = (isbn) => `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`;

// Your own books without a cover (after a restore or an import) get the catalog's again: the
// address they had, else Open Library's by ISBN. One at a time, in the background.
let fetchingCovers = false;
async function fetchMissingCovers() {
  if (fetchingCovers) return;
  fetchingCovers = true;
  try {
    for (const b of store.booksWithoutCover()) {
      const url = b.cover_url || (b.isbns[0] ? openLibraryCover(b.isbns[0]) : null);
      if (!url) continue;
      if (!b.cover_url) store.updateBook(b.id, { cover_url: url }, { touch: false });
      await fetchCatalogCover(b.id);
    }
  } finally {
    fetchingCovers = false;
  }
}

// --- catalog search ---

app.get('/api/search', route(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 200);
  if (q.length < 2) return res.json([]);
  const hits = await search(q, req.user.lang);
  const inLibrary = store.libraryIndex();
  res.json(hits.map((h) => ({ ...h, bookId: inLibrary(h) })));
}));

// Small covers for the search results, through the server so the browser only talks to Regal
app.get('/api/thumb/:source/:id', route(async (req, res) => {
  const url = thumbUrl(req.params.source, req.params.id);
  if (!url) return res.status(404).end();
  try {
    const image = await fetchImage(url);
    res.type('image/jpeg').set('Cache-Control', 'private, max-age=604800').send(image);
  } catch {
    res.status(404).end();
  }
}));

// --- books ---

const extras = () => ({ calibreWebUrl: CALIBRE_WEB_URL || null, readingGoal: readingGoal(), today: store.localDate() });

app.get('/api/books', (req, res) => res.json({ books: store.listBooks(), ...extras() }));

app.get('/api/books/:id', (req, res) => {
  const book = store.getBook(id(req.params.id));
  if (!book) return res.status(404).json({ error: 'not_found' });
  res.json({
    book,
    series: store.seriesBooks(book.series),
    reads: store.listReads(book.id),
    allTags: store.allTags(),
    reader: reader.readerInfo(book),
    ...extras(),
  });
});

// From a catalog: { source: 'openlibrary', work, edition, status } or { source: 'google', volume, status }.
// By hand: { title, authors, status, … } (see cleanBookInput).
app.post('/api/books', route(async (req, res) => {
  const status = STATUSES.includes(req.body.status) ? req.body.status : 'want';
  const inLibrary = store.libraryIndex();
  if (req.body.source === 'openlibrary' || req.body.source === 'google') {
    const known = inLibrary(req.body);
    if (known) return res.status(409).json({ error: 'already_added', id: known });
    const details = await bookDetails(req.body);
    const existing = inLibrary(details);
    if (existing) return res.status(409).json({ error: 'already_added', id: existing });
    const bookId = store.insertBook({ ...details, status });
    await fetchCatalogCover(bookId);
    return res.status(201).json({ id: bookId });
  }
  const fields = cleanBookInput({ ...req.body, status });
  if (!fields.title) throw new BadRequest('title_required');
  if (!datesInOrder(fields.started_on, fields.finished_on)) throw new BadRequest('finished_before_started');
  const existing = fields.isbns?.length && inLibrary(fields);
  if (existing) return res.status(409).json({ error: 'already_added', id: existing });
  // With an ISBN, Open Library may have the cover
  const coverUrl = fields.isbns?.[0] ? openLibraryCover(fields.isbns[0]) : null;
  const bookId = store.insertBook({ ...fields, source: 'manual', cover_url: coverUrl });
  if (coverUrl) await fetchCatalogCover(bookId);
  res.status(201).json({ id: bookId });
}));

app.patch('/api/books/:id', (req, res) => {
  const book = store.getBook(id(req.params.id));
  if (!book) return res.status(404).json({ error: 'not_found' });
  const fields = cleanBookInput(req.body);
  const changes = { ...datesForStatusChange(book, fields.status, store.localDate()), ...fields };
  const started = changes.started_on !== undefined ? changes.started_on : book.started_on;
  const finished = changes.finished_on !== undefined ? changes.finished_on : book.finished_on;
  if (!datesInOrder(started, finished)) throw new BadRequest('finished_before_started');
  store.updateBook(book.id, changes);
  // A page set on the book says where you are, also for the Lesehilfe
  // …and so does finishing it (a position set for reading it again ends there)
  const justFinished = changes.status === 'read' && book.status !== 'read';
  if (justFinished || (changes.current_page !== undefined && changes.current_page !== book.current_page)) reader.pageChanged(book.id);
  const updated = store.getBook(book.id);
  res.json({ book: updated, series: store.seriesBooks(updated.series), allTags: store.allTags() });
});

// All earlier reads, for the stats
app.get('/api/reads', (req, res) => res.json({ reads: store.allReads() }));

app.post('/api/books/:id/reread', (req, res) => {
  const book = store.getBook(id(req.params.id));
  if (!book) return res.status(404).json({ error: 'not_found' });
  const result = store.startReread(book.id, store.localDate());
  reader.pageChanged(book.id);
  res.json({ ...result, series: store.seriesBooks(result.book.series) });
});

app.delete('/api/books/:id/reads/:readId', (req, res) => {
  const book = store.getBook(id(req.params.id));
  if (!book) return res.status(404).json({ error: 'not_found' });
  if (!store.deleteRead(book.id, id(req.params.readId))) return res.status(404).json({ error: 'not_found' });
  res.json({ reads: store.listReads(book.id) });
});

app.delete('/api/books/:id', route(async (req, res) => {
  const book = store.getBook(id(req.params.id));
  if (!book) return res.status(404).json({ error: 'not_found' });
  // Still in Calibre: without this, the next sync would bring it back
  if (book.calibre_uuid && book.in_calibre) store.setJsonSetting('calibre_ignored', [...new Set([...ignoredUuids(), book.calibre_uuid])]);
  store.deleteBook(book.id);
  await removeCover(book.cover_file);
  res.json({ ok: true });
}));

// Fetches the book's catalog data again. Your own entries stay; books in Calibre get theirs from there.
app.post('/api/books/:id/refresh', route(async (req, res) => {
  const book = store.getBook(id(req.params.id));
  if (!book) return res.status(404).json({ error: 'not_found' });
  if (book.in_calibre || !(book.ol_work || book.ol_edition || book.google_id)) return res.status(400).json({ error: 'not_from_catalog' });
  const ref = book.ol_work || book.ol_edition
    ? { source: 'openlibrary', work: book.ol_work, edition: book.ol_edition }
    : { source: 'google', volume: book.google_id };
  const { source, ...details } = await bookDetails(ref);
  const coverChanged = details.cover_url !== book.cover_url || !book.cover_file;
  store.updateBook(book.id, details, { touch: false });
  if (coverChanged) await fetchCatalogCover(book.id);
  const updated = store.getBook(book.id);
  res.json({ book: updated, series: store.seriesBooks(updated.series) });
}));

// Your own cover photo (a JPEG made small in the browser). It is never replaced by a catalog's or Calibre's.
app.put('/api/books/:id/cover', express.raw({ type: 'image/jpeg', limit: '5mb' }), route(async (req, res) => {
  const book = store.getBook(id(req.params.id));
  if (!book) return res.status(404).json({ error: 'not_found' });
  if (!Buffer.isBuffer(req.body) || req.body.length < 100 || req.body[0] !== 0xff || req.body[1] !== 0xd8) return res.status(400).json({ error: 'bad_image' });
  const file = await saveCover(book.id, req.body);
  // Asked again after writing: the cover may have changed (or the book gone) meanwhile
  const current = store.getBook(book.id);
  if (!current) {
    await removeCover(file);
    return res.status(404).json({ error: 'not_found' });
  }
  store.updateBook(book.id, { cover_file: file, cover_source: 'photo', calibre_cover: null });
  await removeCover(current.cover_file);
  res.json({ book: store.getBook(book.id) });
}));

// Removes your photo; the catalog's cover comes back now, Calibre's with the next sync
app.delete('/api/books/:id/cover', route(async (req, res) => {
  const book = store.getBook(id(req.params.id));
  if (!book) return res.status(404).json({ error: 'not_found' });
  store.updateBook(book.id, { cover_file: null, cover_source: null, calibre_cover: null });
  await removeCover(book.cover_file);
  if (book.in_calibre && CALIBRE_LIBRARY) await runSync();
  else await fetchCatalogCover(book.id);
  res.json({ book: store.getBook(book.id) });
}));

// --- Lesehilfe (reader.js) ---

function bookOr404(req, res) {
  const book = store.getBook(id(req.params.id));
  if (!book) res.status(404).json({ error: 'not_found' });
  return book;
}

app.get('/api/books/:id/reader', (req, res) => {
  const book = bookOr404(req, res);
  if (book) res.json(reader.readerInfo(book));
});

// What setting up would send to Gemini, before you decide
app.post('/api/books/:id/reader/estimate', route(async (req, res) => {
  const book = bookOr404(req, res);
  if (book) res.json(await reader.estimate(book));
}));

// Set up, try again after an error, or ({ again: true }) start over
app.post('/api/books/:id/reader', (req, res) => {
  const book = bookOr404(req, res);
  if (book) res.json(reader.startSetup(book, { lang: req.user.lang, again: req.body?.again === true }));
});

app.delete('/api/books/:id/reader', (req, res) => {
  const book = bookOr404(req, res);
  if (!book) return;
  reader.removeReader(book.id);
  res.json(reader.readerInfo(book));
});

app.get('/api/books/:id/reader/overview', (req, res) => {
  const book = bookOr404(req, res);
  if (book) res.json(reader.overview(book));
});

app.put('/api/books/:id/reader/position', (req, res) => {
  const book = bookOr404(req, res);
  if (!book) return;
  reader.setPosition(book, req.body?.position);
  res.json(reader.overview(store.getBook(book.id)));
});

app.get('/api/books/:id/reader/search', (req, res) => {
  const book = bookOr404(req, res);
  if (book) res.json(reader.searchBook(book, String(req.query.q || '').slice(0, 200)));
});

app.post('/api/books/:id/reader/ask', route(async (req, res) => {
  const book = bookOr404(req, res);
  if (book) res.json(await reader.ask(book, { question: req.body?.question, detailed: req.body?.detailed === true, lang: req.user.lang }));
}));

app.delete('/api/books/:id/reader/questions/:qid', (req, res) => {
  const book = bookOr404(req, res);
  if (!book) return;
  if (!reader.deleteQuestion(book.id, id(req.params.qid))) return res.status(404).json({ error: 'not_found' });
  res.json({ ok: true });
});

app.get('/api/export.json', (req, res) => {
  res.set('Cache-Control', 'private, no-store'); // everything you have: no copy in any cache
  res.attachment(`regal-${store.localDate()}.json`)
    .json({ app: 'regal', exportedAt: store.now(), ...store.exportAll() });
});

// --- static files ---

servePrivateFiles(app, '/covers', store.COVER_DIR);
// The barcode scanner's reader is WebAssembly (barcode-detector, kit/README.md)
serveFrontend(app, distDir, { csp: { 'script-src': "'wasm-unsafe-eval'" } });

app.use(errorHandler((err, req, res) => {
  if (err instanceof GeminiError) {
    console.warn(`Gemini: ${err.message}`);
    res.status(err.code === 'gemini_busy' ? 503 : 502).json({ error: err.code });
    return true;
  }
  if (err instanceof EpubError) {
    console.warn(`EPUB: ${err.message}`);
    res.status(422).json({ error: err.code });
    return true;
  }
  if (err instanceof CatalogError) {
    if (err.code === 'not_found') res.status(404).json({ error: 'not_found' });
    else {
      console.warn(`Catalog: ${err.message}`);
      res.status(503).json({ error: err.code });
    }
    return true;
  }
  // fetch() failing outright (no network, timeout)
  if (err.name === 'TimeoutError' || err.cause?.code) {
    console.warn(`Catalog unreachable: ${err.message}`);
    res.status(503).json({ error: 'catalog_failed' });
    return true;
  }
  return false;
}));

await auth.ensureAdmin();
app.listen(PORT, () => console.log(`Regal listening on :${PORT}`));

if (CALIBRE_LIBRARY) {
  runSync();
  if (CALIBRE_SYNC_HOURS > 0) setInterval(runSync, CALIBRE_SYNC_HOURS * 3600_000).unref();
} else {
  console.log('CALIBRE_LIBRARY not set: no Calibre sync.');
}
// Lesehilfe setups a restart interrupted carry on; batches at Google are collected when done
reader.resumeSetups();
if (gemini.configured) reader.startBatchPolling();
