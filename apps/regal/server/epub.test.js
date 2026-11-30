import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countWords, pageParagraphs, parseEpub, readZip } from './epub.js';
import { makeEpub, makeZip, words } from './epub-fixture.js';

test('zip: stored and deflated entries, encrypted ones left out', () => {
  const zip = readZip(makeZip([
    { name: 'a.txt', data: 'stored', store: true },
    { name: 'dir/b.txt', data: 'deflated '.repeat(100) },
    { name: 'secret.txt', data: 'no', encrypted: true },
  ]));
  assert.deepEqual([...zip.keys()], ['a.txt', 'dir/b.txt']);
  assert.equal(zip.get('a.txt')().toString(), 'stored');
  assert.equal(zip.get('dir/b.txt')().toString(), 'deflated '.repeat(100));
});

test('zip: not a zip file', () => {
  assert.throws(() => readZip(Buffer.from('just some text, no zip at all')), { code: 'epub_unreadable' });
  assert.throws(() => parseEpub(makeZip([{ name: 'x.txt', data: 'x' }])), { code: 'epub_unreadable' });
});

test('page text: paragraphs, line breaks, entities, no scripts or footnote markup', () => {
  const html = `<html><head><title>Kopf</title></head><body>
    <h1>Kapitel&nbsp;1</h1><p>„Ja“, sagte sie&hellip; <i>leise</i>.</p>
    <script>var x = 1;</script><p>Zeile<br/>zwei &amp; drei &#8212; vier&#x21;</p><p> </p><div><p>Innen</p></div></body></html>`;
  assert.deepEqual(pageParagraphs(html), ['Kapitel 1', '„Ja“, sagte sie… leise.', 'Zeile zwei & drei — vier!', 'Innen']);
});

test('words are counted like a reader would', () => {
  assert.equal(countWords("Paul's Mutter, Lady Jessica – Bene-Gesserit-Schwester. 1965!"), 6);
});

const BOOK = [
  { title: 'Kapitel 1: Der Anfang', paragraphs: [words(200, 'ANFANG'), words(100)] },
  { title: 'Kapitel 2', paragraphs: [words(250, 'MITTE')] },
  { title: 'Kapitel 3', paragraphs: [words(300, 'ENDE')] },
];

test('an EPUB 3 with a nav: chapters in reading order, cover and title page left out', () => {
  const book = parseEpub(makeEpub({ title: 'Probe', chapters: BOOK, front: true }));
  assert.equal(book.title, 'Probe');
  assert.equal(book.language, 'de');
  assert.deepEqual(book.chapters.map((c) => c.title), ['Kapitel 1: Der Anfang', 'Kapitel 2', 'Kapitel 3']);
  assert.match(book.chapters[0].paragraphs[1], /^ANFANG/);
  assert.match(book.chapters[2].paragraphs.join(' '), /ENDE/);
});

test('an EPUB 2 with an NCX gives the same chapters', () => {
  const book = parseEpub(makeEpub({ chapters: BOOK, toc: 'ncx' }));
  assert.deepEqual(book.chapters.map((c) => c.title), ['Kapitel 1: Der Anfang', 'Kapitel 2', 'Kapitel 3']);
});

test('no table of contents: one chapter per page, titled by its heading', () => {
  const book = parseEpub(makeEpub({ chapters: BOOK, toc: 'none' }));
  assert.deepEqual(book.chapters.map((c) => c.title), ['Kapitel 1: Der Anfang', 'Kapitel 2', 'Kapitel 3']);
});

test('several chapters in one page are cut where their anchors are', () => {
  const book = parseEpub(makeEpub({ chapters: BOOK.map((c) => ({ ...c, file: 'text/all.xhtml' })) }));
  assert.deepEqual(book.chapters.map((c) => c.title), ['Kapitel 1: Der Anfang', 'Kapitel 2', 'Kapitel 3']);
  assert.match(book.chapters[1].paragraphs.join(' '), /MITTE/);
  assert.doesNotMatch(book.chapters[1].paragraphs.join(' '), /ENDE|ANFANG/);
});

test("a part's short title page joins the chapter after it; a chapter split over two files stays one", () => {
  const book = parseEpub(makeEpub({
    chapters: [
      { title: 'Prolog', paragraphs: [words(200)] },
      { title: 'Erster Teil', paragraphs: ['Der Aufbruch'] },
      { title: 'Kapitel 1', paragraphs: [words(200, 'EINS')] },
      { title: null, paragraphs: [words(200, 'WEITER')] }, // a second file without its own entry
    ],
  }));
  assert.deepEqual(book.chapters.map((c) => c.title), ['Prolog', 'Kapitel 1']);
  assert.deepEqual(book.chapters[1].paragraphs.map((p) => p.split(' ')[0]), ['Erster', 'Der', 'Kapitel', 'EINS', 'WEITER']);
});

test('a book with no text at all', () => {
  assert.throws(() => parseEpub(makeEpub({ chapters: [{ title: null, paragraphs: [] }] })), { code: 'epub_empty' });
});

test('zip: offsets and sizes past the end of the file are a broken EPUB, not a crash', () => {
  const zip = makeZip([{ name: 'a.txt', data: 'stored', store: true }]);
  const dir = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  const farOffset = Buffer.from(zip);
  farOffset.writeUInt32LE(0xfffffff0, dir + 42);
  assert.throws(() => readZip(farOffset).get('a.txt')(), { code: 'epub_unreadable' });
  const bigSize = Buffer.from(zip);
  bigSize.writeUInt32LE(0xfffffff0, dir + 20);
  assert.throws(() => readZip(bigSize).get('a.txt')(), { code: 'epub_unreadable' });
  // Said to be deflated, but isn't
  const notDeflate = makeZip([{ name: 'b.txt', data: 'plain text', store: true }]);
  notDeflate.writeUInt16LE(8, notDeflate.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 10);
  assert.throws(() => readZip(notDeflate).get('b.txt')(), { code: 'epub_unreadable' });
});

test('a link with a stray "%" to a file that is not there is skipped', () => {
  const page = `<html><body><h1>Eins</h1><p>${words(200)}</p></body></html>`;
  const book = parseEpub(makeZip([
    { name: 'META-INF/container.xml', data: '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>' },
    {
      name: 'book.opf',
      data: `<package><manifest><item id="a" href="100%.xhtml" media-type="application/xhtml+xml"/><item id="b" href="one.xhtml" media-type="application/xhtml+xml"/></manifest>
        <spine><itemref idref="a"/><itemref idref="b"/></spine></package>`,
    },
    { name: 'one.xhtml', data: page },
  ]));
  assert.deepEqual(book.chapters.map((c) => c.title), ['Eins']);
});

test('unclosed tags, comments and scripts are read in one pass', () => {
  const started = Date.now();
  const html = `<body><p>Anfang hier.</p>${'<p class="x" '.repeat(20_000)}${'<!-- '.repeat(20_000)}`;
  assert.deepEqual(pageParagraphs(html), ['Anfang hier.']);
  assert.deepEqual(pageParagraphs(`<body><p>Vorher.</p>${'<script '.repeat(20_000)}`), ['Vorher.']);
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
});
