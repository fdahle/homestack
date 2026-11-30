// The Lesehilfe: for a book you choose, Regal reads its EPUB from Calibre, cuts it into passages,
// has Gemini make search vectors and go through it chapter by chapter (summary, characters,
// terms), and then answers questions from it. Nothing it shows or says goes past where you are.

import { readFile, stat } from 'node:fs/promises';
import * as store from './db.js';
import { BadRequest, datesForStatusChange, NOT_STARTED } from './books.js';
import { findBookFile } from './calibre.js';
import { parseEpub } from './epub.js';
import { costOf, gemini as defaultGemini, geminiPrices } from './gemini.js';
import {
  chapterAt, chapterRead, fromBlob, ftsAnyQuery, ftsQuery, gatherNotes, mergeRankings, nearest, pageAt, readLimit,
  splitBook, toBlob,
} from './passages.js';
import { CALIBRE_LIBRARY } from './sync.js';

const { db } = store;
let gemini = defaultGemini;
let library = CALIBRE_LIBRARY;
// The chapter pass as one batch (half the price, answered within hours) unless GEMINI_BATCH=0
let useBatch = !['0', 'false', 'no', 'off'].includes(String(process.env.GEMINI_BATCH ?? '1').toLowerCase());
// For the tests: another Gemini, Calibre library, batches or not
export function useServices({ gemini: g, library: l, batch }) {
  if (g) gemini = g;
  if (l !== undefined) library = l;
  if (batch !== undefined) useBatch = batch;
}

export const batchMode = () => useBatch;

// What Gemini writes back per chapter (summary, notes, some thinking), for the estimate
const OUT_TOKENS_PER_CHAPTER = 1500;

const LANGUAGE_NAMES = { de: 'German', en: 'English' };
const languageName = (lang) => LANGUAGE_NAMES[lang] || 'German';
const BOOK_LANGUAGES = { de: 'German', en: 'English', fr: 'French', es: 'Spanish', it: 'Italian', nl: 'Dutch', sv: 'Swedish' };

// Characters per token, roughly, for the estimate before setting up
const CHARS_PER_TOKEN = 3.8;

// --- the stored setup ---

const getReader = (bookId) => db.prepare('SELECT * FROM reader_books WHERE book_id = ?').get(bookId);

function setReader(bookId, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE reader_books SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE book_id = ?`)
    .run(...Object.values(fields), store.now(), bookId);
}

// What a request sent and got back, and what that cost: { tokensIn, tokensOut, embedTokens, batch }
function addUsage(bookId, usage) {
  db.prepare('UPDATE reader_books SET tokens_in = tokens_in + ?, tokens_out = tokens_out + ?, cost = cost + ? WHERE book_id = ?')
    .run(Math.round((usage.tokensIn || 0) + (usage.embedTokens || 0)), Math.round(usage.tokensOut || 0), costOf(usage), bookId);
}

const batchOf = (r) => {
  if (!r?.batch || r.batch === 'off') return null;
  try {
    return JSON.parse(r.batch);
  } catch {
    return null;
  }
};

const chaptersOf = (bookId) => db.prepare('SELECT idx, title, start, words, summary, notes FROM reader_chapters WHERE book_id = ? ORDER BY idx').all(bookId)
  .map((c) => ({ ...c, notes: c.notes ? JSON.parse(c.notes) : null }));

const chapterText = (bookId, idx) => db.prepare('SELECT text FROM reader_passages WHERE book_id = ? AND chapter = ? ORDER BY start').all(bookId, idx)
  .map((p) => p.text).join('\n\n');

function publicSetup(r) {
  if (!r) return null;
  const chapters = db.prepare('SELECT count(*) AS n FROM reader_chapters WHERE book_id = ?').get(r.book_id).n;
  return {
    state: r.state, error: r.error, step: r.step, steps: r.steps, words: r.words, chapters,
    running: queued.has(r.book_id), tokensIn: r.tokens_in, tokensOut: r.tokens_out, cost: r.cost, model: r.model, createdAt: r.created_at,
    waitingForBatch: !!batchOf(r),
  };
}

// Kindle formats Calibre can turn into an EPUB
const KINDLE_FORMATS = ['MOBI', 'AZW3', 'AZW', 'KF8'];

// Why a book can't get a Lesehilfe: 'no_key' (no GEMINI_API_KEY), 'no_epub' (no EPUB in Calibre),
// 'mobi_only' (in Calibre only in a Kindle format: converting it there to EPUB helps)
export function readerReasons(book) {
  const reasons = [];
  if (!gemini.configured) reasons.push('no_key');
  const formats = book.formats || [];
  if (!library || !book.in_calibre || !book.calibre_id) reasons.push('no_epub');
  else if (!formats.includes('EPUB')) reasons.push(formats.some((f) => KINDLE_FORMATS.includes(f)) ? 'mobi_only' : 'no_epub');
  return reasons;
}

export const readerInfo = (book) => ({ reasons: readerReasons(book), setup: publicSetup(getReader(book.id)) });

// Every book with a Lesehilfe, for the settings
export const readerBooks = () => db.prepare(`SELECT r.*, b.title FROM reader_books r JOIN books b ON b.id = r.book_id ORDER BY b.title COLLATE NOCASE`).all()
  .map((r) => ({ id: r.book_id, title: r.title, ...publicSetup(r) }));

// --- reading the EPUB ---

// An EPUB is read whole into memory; one beyond this is mostly pictures, not a novel
const MAX_EPUB_BYTES = 200 * 1024 * 1024;

async function loadBook(book) {
  const missing = readerReasons(book).find((r) => r !== 'no_key');
  if (missing) throw new BadRequest(missing);
  const file = await findBookFile(library, store.DATA_DIR, book.calibre_id, 'EPUB');
  if (!file) throw new BadRequest('no_epub');
  let buffer;
  try {
    if ((await stat(file)).size > MAX_EPUB_BYTES) throw new BadRequest('epub_too_large');
    buffer = await readFile(file);
  } catch (err) {
    if (err instanceof BadRequest) throw err;
    // Calibre lists an EPUB, but the file isn't in the library folder Regal reads
    console.warn(`Lesehilfe: ${file}: ${err.code || err.message}`);
    throw new BadRequest(err.code === 'ENOENT' ? 'epub_missing' : 'epub_unreadable');
  }
  return parseEpub(buffer);
}

// What setting up would mean: chapters, words and the tokens that go to Gemini
// (the text once for the search vectors, once for the pass through the chapters)
export async function estimate(book) {
  const { chapters, passages, words } = splitBook((await loadBook(book)).chapters);
  const text = passages.reduce((s, p) => s + p.text.length, 0) / CHARS_PER_TOKEN;
  const usage = { embedTokens: text, tokensIn: text + chapters.length * 1500, tokensOut: chapters.length * OUT_TOKENS_PER_CHAPTER };
  return {
    chapters: chapters.length,
    words,
    tokens: Math.round(usage.embedTokens + usage.tokensIn + usage.tokensOut),
    cost: costOf({ ...usage, batch: useBatch }),
    costNow: costOf(usage),
    batch: useBatch,
  };
}

// --- setting up, one book at a time, in the background ---

const queued = new Set();
// Asked for again while queued or running (removed and set up anew, say): one more run after it
const again = new Set();
let queue = Promise.resolve();

function enqueue(bookId) {
  if (queued.has(bookId)) {
    again.add(bookId);
    return;
  }
  queued.add(bookId);
  queue = queue.then(async () => {
    try {
      await runSetup(bookId);
    } catch (err) {
      console.warn(`Lesehilfe for book ${bookId}: ${err.message}`);
    } finally {
      queued.delete(bookId);
      if (again.delete(bookId)) enqueue(bookId);
    }
  });
}

// For the tests: waits until every setup has run, the ones queued meanwhile too
export async function setupsDone() {
  let q;
  do {
    q = queue;
    await q;
  } while (q !== queue);
}

// again: start over (a new EPUB, say); your questions and position stay
export function startSetup(book, { lang = 'de', again = false } = {}) {
  const reasons = readerReasons(book);
  if (reasons.length) throw new BadRequest(reasons[0]);
  const r = getReader(book.id);
  if (!r) {
    const at = store.now();
    db.prepare('INSERT INTO reader_books (book_id, state, lang, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(book.id, 'reading', lang === 'en' ? 'en' : 'de', at, at);
  } else if (again) {
    if (queued.has(book.id)) throw new BadRequest('reader_busy');
    setReader(book.id, { state: 'reading', error: null, step: 0, steps: 0, batch: null, lang: lang === 'en' ? 'en' : 'de' });
  } else if (r.error) {
    setReader(book.id, { error: null });
  }
  enqueue(book.id);
  return readerInfo(book);
}

// Setups the server stopped in the middle of (a restart) carry on
export function resumeSetups() {
  for (const r of db.prepare("SELECT book_id FROM reader_books WHERE state != 'ready' AND error IS NULL").all()) enqueue(r.book_id);
}

// Counts up when a Lesehilfe is removed, so a setup still running for it stops
const removals = new Map();

export function removeReader(bookId) {
  removals.set(bookId, (removals.get(bookId) || 0) + 1);
  store.transaction(() => {
    for (const table of ['reader_passages', 'reader_chapters', 'reader_questions', 'reader_books']) {
      db.prepare(`DELETE FROM ${table} WHERE book_id = ?`).run(bookId);
    }
  });
}

async function runSetup(bookId) {
  let r = getReader(bookId);
  const book = store.getBook(bookId);
  if (!r || !book) return;
  // Still the same Lesehilfe: not removed meanwhile (and maybe set up anew, which runs on its own)
  const removed = removals.get(bookId);
  const alive = () => removals.get(bookId) === removed && Boolean(getReader(bookId));
  try {
    if (r.state === 'reading') {
      const { chapters, passages, words } = splitBook((await loadBook(book)).chapters);
      if (!alive()) return; // removed in the meantime
      store.transaction(() => {
        db.prepare('DELETE FROM reader_passages WHERE book_id = ?').run(bookId);
        db.prepare('DELETE FROM reader_chapters WHERE book_id = ?').run(bookId);
        const addChapter = db.prepare('INSERT INTO reader_chapters (book_id, idx, title, start, words) VALUES (?, ?, ?, ?, ?)');
        for (const c of chapters) addChapter.run(bookId, c.idx, c.title, c.start, c.words);
        const addPassage = db.prepare('INSERT INTO reader_passages (book_id, chapter, start, words, text) VALUES (?, ?, ?, ?, ?)');
        for (const p of passages) addPassage.run(bookId, p.chapter, p.start, p.words, p.text);
        setReader(bookId, { state: 'embedding', words, step: 0, steps: passages.length });
      });
    }

    if (!alive()) return;
    r = getReader(bookId);
    if (r?.state === 'embedding') {
      const total = db.prepare('SELECT count(*) AS n FROM reader_passages WHERE book_id = ?').get(bookId).n;
      const todo = db.prepare('SELECT id, text FROM reader_passages WHERE book_id = ? AND vector IS NULL ORDER BY start').all(bookId);
      let done = total - todo.length;
      const save = db.prepare('UPDATE reader_passages SET vector = ? WHERE id = ?');
      for (let i = 0; i < todo.length; i += 100) {
        const batch = todo.slice(i, i + 100);
        const vectors = await gemini.embed(batch.map((p) => p.text), 'document');
        if (!alive()) return;
        store.transaction(() => batch.forEach((p, j) => save.run(toBlob(vectors[j]), p.id)));
        done += batch.length;
        // The embedding API doesn't count tokens; an estimate from the length
        addUsage(bookId, { embedTokens: batch.reduce((s, p) => s + p.text.length, 0) / CHARS_PER_TOKEN });
        setReader(bookId, { step: done, steps: total });
      }
      const chapters = db.prepare('SELECT count(*) AS n FROM reader_chapters WHERE book_id = ?').get(bookId).n;
      setReader(bookId, { state: 'chapters', step: 0, steps: chapters, embed_model: gemini.embedModel });
    }

    if (!alive()) return;
    r = getReader(bookId);
    if (r?.state === 'chapters') {
      const chapters = chaptersOf(bookId);
      const todo = chapters.filter((c) => c.summary == null);
      // As one batch: sent now, collected by pollBatches once Google is done
      if (useBatch && r.batch !== 'off' && todo.length) {
        if (batchOf(r)) return;
        // Every chapter on its own, without the names of the chapters before: what a later
        // chapter reveals about someone stays in that chapter (gatherNotes joins names as you read)
        const none = { people: [], terms: [] };
        const name = await gemini.submitBatch(todo.map((c) => chapterRequest(book, c, chapters.length, chapterText(bookId, c.idx), none, r.lang)), `regal-${bookId}`);
        if (!alive()) return;
        setReader(bookId, { batch: JSON.stringify({ name, chapters: todo.map((c) => c.idx), at: store.now() }), step: chapters.length - todo.length, steps: chapters.length, model: gemini.model });
        return;
      }
      let done = chapters.length - todo.length;
      for (const c of todo) {
        const known = gatherNotes(chapters.filter((x) => x.idx < c.idx && x.notes));
        const { data, tokensIn, tokensOut } = await gemini.generate(chapterRequest(book, c, chapters.length, chapterText(bookId, c.idx), known, r.lang));
        if (!alive()) return;
        c.notes = saveChapter(bookId, c.idx, data);
        c.summary = '';
        addUsage(bookId, { tokensIn, tokensOut });
        setReader(bookId, { step: ++done, steps: chapters.length, model: gemini.model });
      }
      setReader(bookId, { state: 'ready', step: 0, steps: 0, batch: null });
    }
  } catch (err) {
    console.warn(`Lesehilfe for book ${bookId}: ${err.message}`);
    if (alive()) setReader(bookId, { error: err.code || 'setup_failed' });
  }
}

// A chapter's summary and notes from Gemini's answer → the notes
function saveChapter(bookId, idx, data) {
  const notes = cleanNotes(data);
  db.prepare('UPDATE reader_chapters SET summary = ?, notes = ? WHERE book_id = ? AND idx = ?')
    .run(String(data?.summary || '').trim(), JSON.stringify(notes), bookId, idx);
  return notes;
}

// Collects the batches Google has finished. A chapter the batch failed on, or a batch that failed
// as a whole (or came back in a shape Regal doesn't know), goes on as single requests.
// One round at a time: a second call while one runs gets the same, so nothing is counted twice.
let polling = null;
export function pollBatches() {
  polling ??= pollOnce().finally(() => (polling = null));
  return polling;
}

async function pollOnce() {
  const rows = db.prepare("SELECT * FROM reader_books WHERE state = 'chapters' AND error IS NULL AND batch IS NOT NULL AND batch != 'off'").all();
  for (const r of rows) {
    const batch = batchOf(r);
    if (!batch) continue;
    let status;
    try {
      status = await gemini.checkBatch(batch.name);
    } catch (err) {
      if (err.code === 'gemini_failed' && /answers were not where expected/.test(err.message)) status = { done: true, state: 'UNREADABLE' };
      else {
        console.warn(`Lesehilfe batch ${batch.name}: ${err.message}`);
        continue; // try again next time
      }
    }
    // Removed (or set up anew) while asking: that batch isn't this one's any more
    if (!status.done || getReader(r.book_id)?.batch !== r.batch) continue;
    if (status.results) {
      store.transaction(() => batch.chapters.forEach((idx, i) => {
        const res = status.results[i];
        if (!res || res.error) {
          if (res?.error) console.warn(`Lesehilfe batch ${batch.name}, chapter ${idx + 1}: ${res.error.message}`);
          return;
        }
        saveChapter(r.book_id, idx, res.data);
        addUsage(r.book_id, { tokensIn: res.tokensIn, tokensOut: res.tokensOut, batch: true });
      }));
    } else {
      console.warn(`Lesehilfe batch ${batch.name} ended as ${status.state}; the rest goes as single requests`);
    }
    const left = db.prepare('SELECT count(*) AS n FROM reader_chapters WHERE book_id = ? AND summary IS NULL').get(r.book_id).n;
    const total = db.prepare('SELECT count(*) AS n FROM reader_chapters WHERE book_id = ?').get(r.book_id).n;
    if (left) {
      setReader(r.book_id, { batch: 'off', step: total - left, steps: total });
      enqueue(r.book_id);
    } else {
      setReader(r.book_id, { state: 'ready', step: 0, steps: 0, batch: null });
    }
  }
}

// Every minute, and once at the start
let pollTimer = null;
export function startBatchPolling(ms = 60_000) {
  if (pollTimer) return;
  const run = () => pollBatches().catch((err) => console.warn(`Lesehilfe batches: ${err.message}`));
  run();
  pollTimer = setInterval(run, ms);
  pollTimer.unref?.();
}

// --- Gemini's pass through the chapters ---

const CHAPTER_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'What happens in this chapter, 3 to 6 sentences.' },
    characters: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          otherNames: { type: 'array', items: { type: 'string' } },
          note: { type: 'string' },
          relations: {
            type: 'array',
            items: { type: 'object', properties: { to: { type: 'string' }, relation: { type: 'string' } }, required: ['to', 'relation'] },
          },
        },
        required: ['name', 'note'],
      },
    },
    terms: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, kind: { type: 'string', enum: ['place', 'group', 'thing', 'concept'] }, note: { type: 'string' } },
        required: ['name', 'kind', 'note'],
      },
    },
  },
  required: ['summary', 'characters', 'terms'],
};

const chapterSystem = (lang) => `You help someone keep track of a book while they read it. You get one chapter at a time.
Report only what this chapter itself says. Never use anything you may know about this book from elsewhere: the reader hasn't read further, and anything from later in the book would spoil it.
Write in ${languageName(lang)}, plainly, without judging the book.
- summary: what happens in this chapter, 3 to 6 sentences.
- characters: the people (and other beings) who appear or matter in this chapter. For someone already in the list of known characters, use exactly the name given there. note: what this chapter shows or tells about them, one or two sentences. otherNames: other names, titles or nicknames used for them in this chapter. relations: relationships this chapter shows or reveals (to: the other one's name as in the list; relation: what this character is to the other one, a short phrase of one to four words that reads before the other's name (the main tie only, no story), e.g. "mother of", "teacher of", "married to", "enemy of").
- terms: places, groups (families, houses, factions, organisations) and terms a reader may want to look up (invented words, special objects, ideas particular to this world). Leave out everyday things. A term already known only when this chapter adds something to it. note: one sentence.`;

function chapterRequest(book, chapter, total, text, known, lang) {
  const people = known.people.map((p) => (p.otherNames.length ? `${p.name} (${p.otherNames.join(', ')})` : p.name)).join('; ');
  const terms = known.terms.map((t) => t.name).join('; ');
  return {
    system: chapterSystem(lang),
    prompt: [
      `Book: "${book.title}"${book.authors?.length ? ` by ${book.authors.join(', ')}` : ''}`,
      `Chapter ${chapter.idx + 1} of ${total}${chapter.title ? `: ${chapter.title}` : ''}`,
      '',
      `Known characters so far: ${people || 'none yet'}`,
      `Known terms so far: ${terms || 'none yet'}`,
      '',
      '<chapter>',
      text,
      '</chapter>',
    ].join('\n'),
    schema: CHAPTER_SCHEMA,
    thinking: 'LOW',
    maxTokens: 12_000,
  };
}

const str = (v, max = 600) => String(v ?? '').trim().slice(0, max);

// Gemini's chapter notes, with only the fields and sizes the Lesehilfe uses
function cleanNotes(data) {
  const characters = (Array.isArray(data?.characters) ? data.characters : []).slice(0, 80)
    .map((c) => ({
      name: str(c?.name, 120),
      otherNames: (Array.isArray(c?.otherNames) ? c.otherNames : []).map((n) => str(n, 120)).filter(Boolean).slice(0, 10),
      note: str(c?.note),
      relations: (Array.isArray(c?.relations) ? c.relations : []).map((r) => ({ to: str(r?.to, 120), relation: str(r?.relation, 120) }))
        .filter((r) => r.to && r.relation).slice(0, 20),
    }))
    .filter((c) => c.name);
  const terms = (Array.isArray(data?.terms) ? data.terms : []).slice(0, 80)
    .map((t) => ({ name: str(t?.name, 120), kind: ['place', 'group', 'thing', 'concept'].includes(t?.kind) ? t.kind : 'thing', note: str(t?.note) }))
    .filter((t) => t.name);
  return { characters, terms };
}

// --- where you are ---

function requireReader(book) {
  const r = getReader(book.id);
  if (!r) throw new BadRequest('not_set_up');
  return r;
}

// The Lesehilfe page: chapters, where you are, what you may see from there, your questions
export function overview(book) {
  const r = requireReader(book);
  const chapters = chaptersOf(book.id);
  const limit = readLimit(book, r.position, r.words);
  const read = chapters.filter((c) => chapterRead(c, limit));
  const { people, terms } = gatherNotes(read.filter((c) => c.notes));
  const current = limit < r.words ? chapterAt(chapters, limit) : null;
  return {
    book: {
      id: book.id, title: book.title, authors: book.authors, status: book.status, pages: book.pages,
      current_page: book.current_page, series: book.series, series_index: book.series_index,
    },
    setup: publicSetup(r),
    total: r.words,
    position: {
      limit,
      fromPage: r.position == null && book.status !== 'read',
      page: pageAt(limit, r.words, book.pages),
      // Read: the whole book, unless you set a position for reading it again
      full: book.status === 'read' && r.position == null,
      rereading: book.status === 'read' && r.position != null,
      chapter: current?.idx ?? null,
    },
    prices: { ...geminiPrices(), batch: useBatch },
    chapters: chapters.map(({ idx, title, start, words, summary }) => ({ idx, title, start, words, done: summary != null })),
    recap: read.filter((c) => c.summary).map((c) => ({ idx: c.idx, title: c.title, summary: c.summary })),
    people,
    terms,
    questions: questionsOf(book.id),
    seriesBooks: seriesScope(book, r).map((s) => ({ id: s.book.id, title: s.book.title, series_index: s.book.series_index })),
  };
}

// position: words into the book. Sets the page on the book to match (if it has a page count),
// and a book not started yet to "reading".
// null: back to what the book says (the page, or the whole book once read).
// For a book you've read and read again, the status and page stay as they are.
export function setPosition(book, position) {
  const r = requireReader(book);
  if (position === null) {
    setReader(book.id, { position: null });
    return;
  }
  const p = Number(position);
  if (!Number.isFinite(p) || p < 0) throw new BadRequest('bad_position');
  const words = Math.min(r.words, Math.round(p));
  const changes = {};
  const page = pageAt(words, r.words, book.pages);
  if (book.status !== 'read' && page != null && page !== book.current_page) changes.current_page = page;
  if (NOT_STARTED.includes(book.status) && words > 0) Object.assign(changes, datesForStatusChange(book, 'reading', store.localDate()), { status: 'reading' });
  store.transaction(() => {
    if (Object.keys(changes).length) store.updateBook(book.id, changes);
    setReader(book.id, { position: words });
  });
}

// The page on the book changed, or you finished it: from now on the book says where you are
export function pageChanged(bookId) {
  if (getReader(bookId)) setReader(bookId, { position: null });
}

// --- searching the text (no Gemini) ---

// Passages with all the words in them, up to where you are, in the book's order
export function searchBook(book, q) {
  const r = requireReader(book);
  const query = ftsQuery(q);
  if (!query || r.state === 'reading') return { hits: [] };
  const limit = readLimit(book, r.position, r.words);
  const titles = new Map(db.prepare('SELECT idx, title FROM reader_chapters WHERE book_id = ?').all(book.id).map((c) => [c.idx, c.title]));
  const rows = db.prepare(`SELECT p.id, p.chapter, p.start, snippet(reader_fts, 0, char(2), char(3), '…', 24) AS snippet
    FROM reader_fts JOIN reader_passages p ON p.id = reader_fts.rowid
    WHERE reader_fts MATCH ? AND p.book_id = ? AND p.start + p.words <= ?
    ORDER BY p.start LIMIT 300`).all(query, book.id, limit);
  return { hits: rows.map((h) => ({ id: h.id, chapter: h.chapter, chapterTitle: titles.get(h.chapter) ?? null, snippet: h.snippet })) };
}

// --- questions ---

// Earlier books of the series you've read and set up (with the same search vectors): a question
// may draw on all of them, and on this one up to where you are
function seriesScope(book, r) {
  if (!book.series || book.series_index == null) return [];
  return db.prepare(`SELECT b.id FROM books b JOIN reader_books r ON r.book_id = b.id
      WHERE b.series = ? COLLATE NOCASE AND b.id != ? AND b.series_index < ? AND b.status = 'read'
        AND r.state = 'ready' AND r.embed_model IS ?
      ORDER BY b.series_index`).all(book.series, book.id, book.series_index, r.embed_model)
    .map(({ id }) => ({ book: store.getBook(id), reader: getReader(id) }))
    .map((s) => ({ ...s, limit: s.reader.words }));
}

function questionsOf(bookId) {
  return db.prepare('SELECT id, question, answer, position, detailed, created_at FROM reader_questions WHERE book_id = ? ORDER BY id DESC LIMIT 100').all(bookId)
    .map((q) => ({ ...q, detailed: !!q.detailed, answer: JSON.parse(q.answer) }));
}

export const deleteQuestion = (bookId, id) => db.prepare('DELETE FROM reader_questions WHERE book_id = ? AND id = ?').run(bookId, id).changes > 0;

const SEARCH_SCHEMA = {
  type: 'object',
  properties: { queries: { type: 'array', items: { type: 'string' } } },
  required: ['queries'],
};

const ANSWER_SCHEMA = {
  type: 'object',
  properties: {
    answerable: { type: 'boolean' },
    sentences: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, sources: { type: 'array', items: { type: 'integer' } } },
        required: ['text', 'sources'],
      },
    },
  },
  required: ['answerable', 'sentences'],
};

const CHECK_SCHEMA = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { sentence: { type: 'integer' }, verdict: { type: 'string', enum: ['supported', 'partly', 'unsupported'] } },
        required: ['sentence', 'verdict'],
      },
    },
  },
  required: ['verdicts'],
};

const searchSystem = (bookLanguage) => `You turn a reader's question about a book into 2 to 4 short full-text search queries that find the passages answering it.
Use names as the book writes them, places, and distinctive words the book itself would use, in the book's language (${bookLanguage}). Each query is a few words, no operators.`;

const answerSystem = (lang, detailed) => `You answer a reader's question about the book they are reading, using only the numbered sources given: passages from the book and summaries of chapters.
The reader has read exactly as far as these sources go. Never use anything you may know about this book from elsewhere, and never hint at what happens later: that would spoil it.
If the sources don't answer the question, set answerable to false and say in one sentence that the part read so far doesn't tell.
Write in ${languageName(lang)}, plainly, ${detailed ? 'in detail where the sources allow (up to about 12 sentences)' : 'as briefly as the question allows (usually 1 to 5 sentences)'}.
Every sentence lists the numbers of the sources it rests on. Put things in your own words; quote at most a few words of the book.`;

const CHECK_SYSTEM = `You check an answer about a book against its sources. For every numbered sentence, judge by the sources cited with it alone:
"supported": everything it says is in them; "partly": some of it is, some is added or inferred; "unsupported": they don't say it.`;

// question → the stored question with Gemini's answer: search terms, both searches, the answer,
// then every sentence checked against its sources
export async function ask(book, { question, detailed = false, lang = 'de' }) {
  const r = requireReader(book);
  if (r.state !== 'ready') throw new BadRequest('reader_not_ready');
  const q = String(question || '').trim().slice(0, 1000);
  if (!q) throw new BadRequest('question_required');
  lang = lang === 'en' ? 'en' : 'de';
  const limit = readLimit(book, r.position, r.words);
  const scope = [...seriesScope(book, r), { book, reader: r, limit }];
  if (limit <= 0 && scope.length === 1) throw new BadRequest('nothing_read');
  let tokensIn = 0;
  let tokensOut = 0;
  const count = (res) => {
    tokensIn += res.tokensIn;
    tokensOut += res.tokensOut;
    return res.data;
  };

  // 1. Search terms, with the names known so far
  const chapters = chaptersOf(book.id);
  const known = gatherNotes(chapters.filter((c) => chapterRead(c, limit) && c.notes));
  const names = known.people.slice(0, 80).map((p) => p.name).join(', ');
  const plan = count(await gemini.generate({
    system: searchSystem(BOOK_LANGUAGES[book.language] || 'the book\'s own'),
    prompt: `Book: "${book.title}"\nKnown names: ${names || '–'}\n\nQuestion: ${q}`,
    schema: SEARCH_SCHEMA,
    thinking: 'MINIMAL',
    maxTokens: 2000,
  }));
  const queries = (Array.isArray(plan?.queries) ? plan.queries : []).map((s) => str(s, 200)).filter(Boolean).slice(0, 4);

  // 2. Full-text and vector search in every book of the scope, merged
  const vectors = await gemini.embed([q, ...queries], 'query');
  const lists = [];
  for (const s of scope) {
    if (s.limit <= 0) continue;
    const items = db.prepare('SELECT id, vector FROM reader_passages WHERE book_id = ? AND start + words <= ? AND vector IS NOT NULL').all(s.book.id, s.limit)
      .map((p) => ({ id: p.id, vector: fromBlob(p.vector) }));
    for (const v of vectors) lists.push(nearest(items, v, 20));
    const fts = db.prepare(`SELECT p.id FROM reader_fts JOIN reader_passages p ON p.id = reader_fts.rowid
      WHERE reader_fts MATCH ? AND p.book_id = ? AND p.start + p.words <= ? ORDER BY bm25(reader_fts) LIMIT 20`);
    for (const text of [q, ...queries]) {
      const match = ftsAnyQuery(text);
      if (match) lists.push(fts.all(match, s.book.id, s.limit).map((p) => p.id));
    }
  }
  const ids = mergeRankings(lists).slice(0, detailed ? 24 : 12);

  // 3. The sources: those passages in the book's order, then the summaries of the chapters read
  const order = new Map(scope.map((s, i) => [s.book.id, i]));
  const titleOf = new Map(scope.map((s) => [s.book.id, s.book.title]));
  const chapterTitles = new Map();
  for (const s of scope) {
    for (const c of db.prepare('SELECT idx, title FROM reader_chapters WHERE book_id = ?').all(s.book.id)) chapterTitles.set(`${s.book.id}:${c.idx}`, c.title);
  }
  const passages = ids.length
    ? db.prepare(`SELECT id, book_id, chapter, start, text FROM reader_passages WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids)
    : [];
  passages.sort((a, b) => order.get(a.book_id) - order.get(b.book_id) || a.start - b.start);
  const sources = passages.map((p) => ({
    kind: 'passage', bookId: p.book_id, bookTitle: titleOf.get(p.book_id), chapter: p.chapter,
    chapterTitle: chapterTitles.get(`${p.book_id}:${p.chapter}`) ?? null, text: p.text,
  }));
  for (const s of scope) {
    // Earlier books' summaries only when you asked for a detailed answer: they make the request long
    if (s.book.id !== book.id && !detailed) continue;
    const own = s.book.id === book.id ? chapters : chaptersOf(s.book.id);
    for (const c of own) {
      if (!c.summary || !chapterRead(c, s.limit)) continue;
      sources.push({ kind: 'summary', bookId: s.book.id, bookTitle: s.book.title, chapter: c.idx, chapterTitle: c.title, text: c.summary });
    }
  }
  sources.forEach((s, i) => (s.n = i + 1));
  const label = (s) => `[${s.n}] ${s.kind === 'summary' ? 'Summary of ' : ''}${scope.length > 1 ? `"${s.bookTitle}", ` : ''}chapter ${s.chapter + 1}${s.chapterTitle ? ` (${s.chapterTitle})` : ''}`;

  let answerable = false;
  let sentences = [];
  if (sources.length) {
    // 4. The answer
    const answer = count(await gemini.generate({
      system: answerSystem(lang, detailed),
      prompt: [`Book: "${book.title}"${book.authors?.length ? ` by ${book.authors.join(', ')}` : ''}`, '', 'Sources:', '',
        ...sources.map((s) => `${label(s)}\n${s.text}\n`), `Question: ${q}`].join('\n'),
      schema: ANSWER_SCHEMA,
      thinking: detailed ? 'HIGH' : 'MEDIUM',
      maxTokens: detailed ? 24_000 : 12_000,
    }));
    answerable = answer?.answerable !== false;
    sentences = (Array.isArray(answer?.sentences) ? answer.sentences : [])
      .map((s) => ({
        text: str(s?.text, 2000),
        sources: [...new Set((Array.isArray(s?.sources) ? s.sources : []).map(Number).filter((n) => n >= 1 && n <= sources.length))],
      }))
      .filter((s) => s.text);

    // 5. Every sentence against what it cites
    if (answerable && sentences.length) {
      const toCheck = sentences.map((s, i) => ({ ...s, i })).filter((s) => s.sources.length);
      for (const s of sentences) s.check = s.sources.length ? 'supported' : 'unsupported';
      if (toCheck.length) {
        const cited = [...new Set(toCheck.flatMap((s) => s.sources))].sort((a, b) => a - b);
        const check = count(await gemini.generate({
          system: CHECK_SYSTEM,
          prompt: ['Sources:', '', ...cited.map((n) => `${label(sources[n - 1])}\n${sources[n - 1].text}\n`), 'Sentences:',
            ...toCheck.map((s) => `${s.i + 1}. ${s.text} (sources: ${s.sources.join(', ')})`)].join('\n'),
          schema: CHECK_SCHEMA,
          thinking: 'LOW',
          maxTokens: 6000,
        }));
        for (const v of Array.isArray(check?.verdicts) ? check.verdicts : []) {
          const s = sentences[Number(v?.sentence) - 1];
          if (s?.sources.length && ['supported', 'partly', 'unsupported'].includes(v.verdict)) s.check = v.verdict;
        }
      }
    }
  }
  if (!sentences.length) {
    answerable = false;
    sentences = [{ text: lang === 'en' ? "The part you've read so far doesn't say." : 'Dazu steht in dem, was du bisher gelesen hast, nichts.', sources: [] }];
  }

  // Only the sources an answer cites are kept with it, numbered as in the answer
  const usedNumbers = new Set(sentences.flatMap((s) => s.sources));
  const stored = {
    answerable,
    sentences,
    sources: sources.filter((s) => usedNumbers.has(s.n)),
    books: scope.length > 1 ? scope.map((s) => s.book.title) : [],
  };
  const embedTokens = [q, ...queries].join(' ').length / CHARS_PER_TOKEN;
  stored.cost = costOf({ tokensIn, tokensOut, embedTokens });
  addUsage(book.id, { tokensIn, tokensOut, embedTokens });
  const { lastInsertRowid } = db.prepare('INSERT INTO reader_questions (book_id, question, answer, position, detailed, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(book.id, q, JSON.stringify(stored), limit, detailed ? 1 : 0, store.now());
  return questionsOf(book.id).find((x) => x.id === Number(lastInsertRowid));
}
