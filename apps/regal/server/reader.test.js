// The Lesehilfe from start to end: a Calibre library with an EPUB, a fresh Regal database in a
// temp folder, and a stand-in for Gemini that answers by the shape of what it is asked
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCalibreLibrary } from './calibre-fixture.js';
import { makeEpub, words } from './epub-fixture.js';
import { GeminiError } from './gemini.js';
import { normalize } from './passages.js';

const dataDir = mkdtempSync(join(tmpdir(), 'regal-reader-'));
const lib = mkdtempSync(join(tmpdir(), 'regal-reader-library-'));
process.env.DATA_DIR = dataDir;
const store = await import('./db.js');
const reader = await import('./reader.js');

test.after(() => {
  store.db.close();
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(lib, { recursive: true, force: true });
});

// Four chapters of 600 words; Kira appears in the first, third and fourth, the fourth is the ending
const chapter = (title, marker) => ({ title, paragraphs: [words(300, marker), words(300)] });
const BOOK = makeEpub({
  title: 'Sternensand',
  chapters: [chapter('Ankunft', 'Kira ALPHA'), chapter('Die Stadt', 'BETA'), chapter('Verrat', 'Kira GAMMA'), chapter('Das Ende', 'Kira OMEGA')],
});
const SEQUEL = makeEpub({ title: 'Sternenstaub', chapters: [chapter('Neubeginn', 'Kira DELTA'), chapter('Zweifel', 'EPSILON')] });
makeCalibreLibrary(lib, [
  { id: 501, title: 'Sternensand', authors: ['Ada Autorin'], uuid: 'u-501', formats: ['EPUB'], files: { EPUB: BOOK } },
  { id: 502, title: 'Sternenstaub', authors: ['Ada Autorin'], uuid: 'u-502', formats: ['EPUB'], files: { EPUB: SEQUEL } },
  { id: 503, title: 'Nur Papier', authors: ['Ada Autorin'], uuid: 'u-503', formats: ['PDF'] },
  // Listed with an EPUB, but no file in the folder (like a library copied without its books)
  { id: 504, title: 'Verschollen', authors: ['Ada Autorin'], uuid: 'u-504', formats: ['EPUB'] },
  { id: 505, title: 'Sternenlicht', authors: ['Ada Autorin'], uuid: 'u-505', formats: ['EPUB'], files: { EPUB: BOOK } },
]);

// A search vector from the words in a text, so passages sharing words with a question come close
function vectorOf(text) {
  const v = new Array(64).fill(0);
  for (const w of String(text).toLowerCase().match(/\p{L}+/gu) || []) {
    let h = 0;
    for (const ch of w) h = (h * 31 + ch.codePointAt(0)) % 64;
    v[h] += 1;
  }
  return normalize(v);
}

const calls = [];
let failNext = null;
const fake = {
  configured: true,
  model: 'fake-flash',
  embedModel: 'fake-embed',
  async embed(texts, kind) {
    calls.push({ type: 'embed', kind, texts });
    return texts.map(vectorOf);
  },
  async generate(req) {
    calls.push({ type: 'generate', req });
    if (failNext) {
      const err = failNext;
      failNext = null;
      throw err;
    }
    const keys = Object.keys(req.schema?.properties || {});
    if (keys.includes('summary')) {
      const n = Number(/Chapter (\d+) of/.exec(req.prompt)[1]);
      const kira = /Kira/.test(req.prompt.split('<chapter>')[1]);
      return {
        data: {
          summary: `Zusammenfassung ${n}`,
          characters: kira ? [{ name: 'Kira', otherNames: n === 4 ? ['Die Verräterin'] : [], note: `Kira in Kapitel ${n}.` }] : [],
          terms: [{ name: `Ort ${n}`, kind: 'place', note: `Ein Ort aus Kapitel ${n}.` }],
        },
        tokensIn: 1000,
        tokensOut: 100,
      };
    }
    if (keys.includes('queries')) return { data: { queries: ['Kira'] }, tokensIn: 50, tokensOut: 5 };
    if (keys.includes('answerable')) {
      return {
        data: { answerable: true, sentences: [{ text: 'Belegt.', sources: [1] }, { text: 'Ohne Quelle.', sources: [] }, { text: 'Halb.', sources: [2, 99] }] },
        tokensIn: 3000,
        tokensOut: 200,
      };
    }
    if (keys.includes('verdicts')) return { data: { verdicts: [{ sentence: 1, verdict: 'supported' }, { sentence: 3, verdict: 'partly' }] }, tokensIn: 800, tokensOut: 20 };
    throw new Error(`Unexpected request: ${keys}`);
  },
};
// Single requests here; the batch has a test of its own
reader.useServices({ gemini: fake, library: lib, batch: false });

const addBook = (calibreId, fields = {}) => store.insertBook({
  source: 'calibre', title: `Buch ${calibreId}`, authors: ['Ada Autorin'], calibre_id: calibreId, calibre_uuid: `u-${calibreId}`,
  in_calibre: 1, formats: ['EPUB'], status: 'unread', ...fields,
});
const book = (id) => store.getBook(id);
const promptsSent = () => calls.filter((c) => c.type === 'generate').map((c) => c.req.prompt).join('\n');

let sand;

test('who can have a Lesehilfe: an EPUB in Calibre and a Gemini key', () => {
  const paper = addBook(503, { title: 'Nur Papier', formats: ['PDF'] });
  assert.deepEqual(reader.readerReasons(book(paper)), ['no_epub']);
  reader.useServices({ gemini: { ...fake, configured: false } });
  assert.deepEqual(reader.readerReasons(book(paper)), ['no_key', 'no_epub']);
  reader.useServices({ gemini: fake });
  assert.throws(() => reader.startSetup(book(paper)), { code: 'no_epub' });
  store.deleteBook(paper);
  // Only a Kindle format: converting it in Calibre would help
  assert.deepEqual(reader.readerReasons({ in_calibre: 1, calibre_id: 9, formats: ['AZW3', 'MOBI'] }), ['mobi_only']);
  assert.deepEqual(reader.readerReasons({ in_calibre: 0, calibre_id: 9, formats: ['MOBI'] }), ['no_epub']);
});

test('Calibre lists an EPUB, but the file is not in the folder', async () => {
  const lost = addBook(504, { title: 'Verschollen' });
  await assert.rejects(reader.estimate(book(lost)), { code: 'epub_missing' });
  store.deleteBook(lost);
});

test('the estimate before setting up', async () => {
  sand = addBook(501, { title: 'Sternensand', pages: 200, series: 'Sterne', series_index: 1 });
  const e = await reader.estimate(book(sand));
  assert.equal(e.chapters, 4);
  assert.ok(e.words >= 2400 && e.words < 2420, String(e.words)); // the chapter headings count too
  assert.ok(e.tokens > 2000);
  assert.equal(calls.length, 0, 'the estimate asks Gemini nothing');
  // What it would cost: without a batch the chapter pass costs twice as much
  assert.ok(e.cost > 0 && e.costNow >= e.cost);
  assert.equal(e.batch, false);
});

test('setting up: passages with vectors, then a summary and notes per chapter', async () => {
  const info = reader.startSetup(book(sand), { lang: 'de' });
  assert.equal(info.setup.state, 'reading');
  await reader.setupsDone();
  const { setup } = reader.readerInfo(book(sand));
  assert.equal(setup.state, 'ready');
  assert.equal(setup.error, null);
  assert.equal(setup.chapters, 4);
  assert.ok(setup.words >= 2400 && setup.words < 2420);
  assert.equal(setup.tokensOut, 400);
  assert.ok(setup.cost > 0, 'what it cost is counted');
  assert.ok(setup.tokensIn > 4000);
  const embeds = calls.filter((c) => c.type === 'embed');
  assert.equal(embeds.length, 1);
  assert.equal(embeds[0].kind, 'document');
  assert.equal(embeds[0].texts.length, 8);
  // Each chapter's request knows who came before, but not what comes after
  const chapterPrompts = calls.filter((c) => c.type === 'generate').map((c) => c.req.prompt);
  assert.match(chapterPrompts[0], /Known characters so far: none yet/);
  assert.match(chapterPrompts[2], /Known characters so far: Kira/);
  assert.doesNotMatch(chapterPrompts[0], /BETA|GAMMA|OMEGA/);
});

test('not started: nothing to see yet', () => {
  const o = reader.overview(book(sand));
  assert.equal(o.position.limit, 0);
  assert.equal(o.position.chapter, 0);
  assert.deepEqual(o.recap, []);
  assert.deepEqual(o.people, []);
  assert.deepEqual(reader.searchBook(book(sand), 'Kira').hits, []);
});

// Where chapter three starts, i.e. right after chapter two
let afterTwo;
let total;

test('a position after chapter two: the book becomes "reading", the page follows, nothing from later shows', () => {
  ({ total } = reader.overview(book(sand)));
  afterTwo = reader.overview(book(sand)).chapters[2].start;
  reader.setPosition(book(sand), afterTwo);
  const b = book(sand);
  assert.equal(b.status, 'reading');
  assert.equal(b.started_on, store.localDate());
  assert.equal(b.current_page, Math.round((200 * afterTwo) / total));
  const o = reader.overview(b);
  assert.equal(o.position.limit, afterTwo);
  assert.equal(o.position.fromPage, false);
  assert.equal(o.position.chapter, 2);
  assert.deepEqual(o.recap.map((c) => c.summary), ['Zusammenfassung 1', 'Zusammenfassung 2']);
  assert.deepEqual(o.people.map((p) => [p.name, p.otherNames, p.notes.length]), [['Kira', [], 1]]);
  assert.deepEqual(o.terms.map((t) => t.name), ['Ort 1', 'Ort 2']);
  const hits = reader.searchBook(b, 'kira');
  assert.deepEqual(hits.hits.map((h) => h.chapterTitle), ['Ankunft']);
  assert.match(hits.hits[0].snippet, /\u0002Kira\u0003/);
  assert.throws(() => reader.setPosition(b, -5), { code: 'bad_position' });
});

test('a question: search terms, both searches, an answer, every sentence checked, nothing past where you are', async () => {
  calls.length = 0;
  const q = await reader.ask(book(sand), { question: 'Wer ist Kira?', lang: 'de' });
  assert.equal(q.question, 'Wer ist Kira?');
  assert.equal(q.position, afterTwo);
  assert.deepEqual(q.answer.sentences.map((s) => [s.text, s.sources, s.check]), [
    ['Belegt.', [1], 'supported'], ['Ohne Quelle.', [], 'unsupported'], ['Halb.', [2], 'partly'],
  ]);
  // Only what the answer cites is kept, with its chapter
  assert.deepEqual(q.answer.sources.map((s) => s.n), [1, 2]);
  assert.ok(q.answer.sources.every((s) => s.chapter <= 1));
  const sent = promptsSent();
  assert.doesNotMatch(sent, /GAMMA|OMEGA|Zusammenfassung 3/);
  assert.match(sent, /ALPHA/);
  assert.match(sent, /Zusammenfassung 2/);
  const embed = calls.find((c) => c.type === 'embed');
  assert.deepEqual(embed.texts, ['Wer ist Kira?', 'Kira']);
  assert.equal(embed.kind, 'query');
  assert.equal(reader.overview(book(sand)).questions.length, 1);
  assert.ok(q.answer.cost > 0);
});

test('the page on the book counts again once you change it there', () => {
  store.updateBook(sand, { current_page: 150 });
  reader.pageChanged(sand);
  const o = reader.overview(book(sand));
  assert.equal(o.position.fromPage, true);
  assert.equal(o.position.limit, Math.round(total * 0.75));
  assert.equal(o.recap.length, o.chapters.filter((c) => c.start + c.words <= o.position.limit).length);
});

test('read: the whole book', () => {
  store.updateBook(sand, { status: 'read' });
  const o = reader.overview(book(sand));
  assert.equal(o.position.full, true);
  assert.equal(o.position.limit, total);
  assert.deepEqual(o.people[0].otherNames, ['Die Verräterin']);
  assert.equal(reader.searchBook(book(sand), 'Kira').hits.length, 3);
});

test('read, and reading it again: a position you set counts, the status stays; back to the whole book', () => {
  const o = reader.overview(book(sand));
  const second = o.chapters[1].start;
  reader.setPosition(book(sand), second);
  let again = reader.overview(book(sand));
  assert.equal(book(sand).status, 'read');
  assert.equal(again.position.rereading, true);
  assert.equal(again.position.full, false);
  assert.equal(again.position.limit, second);
  assert.equal(again.recap.length, 1);
  reader.setPosition(book(sand), null);
  again = reader.overview(book(sand));
  assert.equal(again.position.full, true);
  assert.equal(again.position.limit, total);
});

test('a failed step can be tried again and carries on where it stopped', async () => {
  const dust = addBook(502, { title: 'Sternenstaub', pages: 100, series: 'Sterne', series_index: 2, status: 'reading' });
  calls.length = 0;
  failNext = new GeminiError('gemini_busy');
  reader.startSetup(book(dust));
  await reader.setupsDone();
  let { setup } = reader.readerInfo(book(dust));
  assert.equal(setup.state, 'chapters');
  assert.equal(setup.error, 'gemini_busy');
  reader.startSetup(book(dust));
  await reader.setupsDone();
  ({ setup } = reader.readerInfo(book(dust)));
  assert.equal(setup.state, 'ready');
  assert.equal(setup.error, null);
  assert.equal(calls.filter((c) => c.type === 'embed').length, 1, 'the vectors were made once');
});

test('a series: the earlier book you read counts in full, this one up to where you are', async () => {
  const dust = store.allBooks().find((b) => b.title === 'Sternenstaub');
  const o = reader.overview(dust);
  assert.deepEqual(o.seriesBooks.map((s) => s.title), ['Sternensand']);
  calls.length = 0;
  const q = await reader.ask(dust, { question: 'Was weiß ich über Kira?', detailed: true, lang: 'de' });
  assert.deepEqual(q.answer.books, ['Sternensand', 'Sternenstaub']);
  assert.equal(q.detailed, true);
  const sent = promptsSent();
  assert.match(sent, /OMEGA|Zusammenfassung 4/, 'the earlier book whole');
  assert.doesNotMatch(sent, /DELTA|EPSILON/, 'nothing of this one yet');
  // Not the earlier book once you haven't finished it
  store.updateBook(sand, { status: 'reading' });
  assert.deepEqual(reader.overview(dust).seriesBooks, []);
  await assert.rejects(reader.ask(dust, { question: 'Wer?' }), { code: 'nothing_read' });
});

test('the chapter pass as a batch: half the price, collected when Google is done, the rest as single requests', async () => {
  const light = addBook(505, { title: 'Sternenlicht' });
  const sent = [];
  let answer = { state: 'RUNNING', done: false, results: null };
  reader.useServices({
    batch: true,
    gemini: {
      ...fake,
      async submitBatch(reqs, name) {
        sent.push({ reqs, name });
        return 'batches/b1';
      },
      async checkBatch(name) {
        assert.equal(name, 'batches/b1');
        return answer;
      },
    },
  });
  try {
    reader.startSetup(book(light));
    await reader.setupsDone();
    let { setup } = reader.readerInfo(book(light));
    assert.equal(setup.state, 'chapters');
    assert.equal(setup.waitingForBatch, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].reqs.length, 4);
    // Every chapter on its own: no names from the chapters before
    assert.ok(sent[0].reqs.every((r) => /Known characters so far: none yet/.test(r.prompt)));

    // Still running: nothing changes
    await reader.pollBatches();
    assert.equal(reader.readerInfo(book(light)).setup.waitingForBatch, true);

    // Done: three chapters came back, the last one failed in the batch
    const costBefore = reader.readerInfo(book(light)).setup.cost;
    const results = [];
    for (const r of sent[0].reqs.slice(0, 3)) results.push(await fake.generate(r));
    results.push({ error: new GeminiError('gemini_failed', 'failed in the batch') });
    answer = { state: 'SUCCEEDED', done: true, results };
    calls.length = 0;
    await reader.pollBatches();
    await reader.setupsDone();
    ({ setup } = reader.readerInfo(book(light)));
    assert.equal(setup.state, 'ready');
    assert.equal(setup.waitingForBatch, false);
    // The failed chapter went as a single request, knowing the names before it
    const single = calls.filter((c) => c.type === 'generate');
    assert.equal(single.length, 1);
    assert.match(single[0].req.prompt, /Chapter 4 of 4/);
    assert.match(single[0].req.prompt, /Known characters so far: Kira/);
    // Three chapters at half price and one at full: 3 × 0.5 + 1 = 2.5 single chapters' worth
    const perChapter = (1000 * 0.75 + 100 * 3.75) / 1e6;
    assert.ok(Math.abs(setup.cost - costBefore - 2.5 * perChapter) < 1e-9, String(setup.cost - costBefore));
  } finally {
    reader.useServices({ gemini: fake, batch: false });
    store.deleteBook(light);
  }
});

test('a batch that fails as a whole: the chapters go as single requests', async () => {
  const light = addBook(505, { title: 'Sternenlicht' });
  reader.useServices({
    batch: true,
    gemini: { ...fake, submitBatch: async () => 'batches/b2', checkBatch: async () => ({ state: 'EXPIRED', done: true, results: null }) },
  });
  try {
    reader.startSetup(book(light));
    await reader.setupsDone();
    await reader.pollBatches();
    await reader.setupsDone();
    const { setup } = reader.readerInfo(book(light));
    assert.equal(setup.state, 'ready');
    assert.equal(reader.overview(book(light)).chapters.every((c) => c.done), true);
  } finally {
    reader.useServices({ gemini: fake, batch: false });
    store.deleteBook(light);
  }
});

test('removing a Lesehilfe takes its passages and search index with it; deleting the book too', () => {
  const dust = store.allBooks().find((b) => b.title === 'Sternenstaub');
  reader.removeReader(dust.id);
  assert.equal(reader.readerInfo(dust).setup, null);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM reader_passages WHERE book_id = ?').get(dust.id).n, 0);
  store.deleteBook(sand);
  for (const table of ['reader_books', 'reader_chapters', 'reader_passages', 'reader_questions']) {
    assert.equal(store.db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0, table);
  }
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM reader_fts WHERE reader_fts MATCH 'kira'").get().n, 0);
});

test('removed and set up again while the first setup still runs: the old one stops, the new one runs', async () => {
  const light = addBook(505, { title: 'Sternenlicht' });
  let release;
  const gate = new Promise((r) => (release = r));
  let embeds = 0;
  reader.useServices({
    gemini: {
      ...fake,
      async embed(texts, kind) {
        if (++embeds === 1) await gate; // the first setup waits here
        return fake.embed(texts, kind);
      },
    },
  });
  try {
    reader.startSetup(book(light));
    while (embeds === 0) await new Promise((r) => setTimeout(r, 5));
    reader.removeReader(light);
    reader.startSetup(book(light));
    release();
    await reader.setupsDone();
    const { setup } = reader.readerInfo(book(light));
    assert.equal(setup.state, 'ready');
    assert.equal(setup.chapters, 4);
    assert.equal(setup.tokensOut, 400, 'each chapter counted once');
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM reader_passages WHERE book_id = ? AND vector IS NULL').get(light).n, 0);
  } finally {
    reader.useServices({ gemini: fake });
    store.deleteBook(light);
  }
});

test('two batch rounds at once collect a batch once, so its cost counts once', async () => {
  const light = addBook(505, { title: 'Sternenlicht' });
  let sent = null;
  reader.useServices({
    batch: true,
    gemini: {
      ...fake,
      async submitBatch(reqs) {
        sent = reqs;
        return 'batches/b3';
      },
      async checkBatch() {
        await new Promise((r) => setTimeout(r, 20));
        return { state: 'SUCCEEDED', done: true, results: await Promise.all(sent.map((r) => fake.generate(r))) };
      },
    },
  });
  try {
    reader.startSetup(book(light));
    await reader.setupsDone();
    const before = reader.readerInfo(book(light)).setup;
    await Promise.all([reader.pollBatches(), reader.pollBatches()]);
    await reader.setupsDone();
    const { setup } = reader.readerInfo(book(light));
    assert.equal(setup.state, 'ready');
    assert.equal(setup.tokensOut - before.tokensOut, 400);
  } finally {
    reader.useServices({ gemini: fake, batch: false });
    store.deleteBook(light);
  }
});
