import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chapterAt, ftsAnyQuery, ftsQuery, fromBlob, gatherNotes, mergeRankings, nearest, normalize, pageAt, passageRead, readLimit,
  splitBook, toBlob,
} from './passages.js';
import { words } from './epub-fixture.js';

test('a book cut into passages of about 300 words, never across a chapter', () => {
  const { chapters, passages, words: total } = splitBook([
    { title: 'Eins', paragraphs: Array.from({ length: 10 }, () => words(100)) },
    { title: 'Zwei', paragraphs: [words(50)] },
    { title: 'Leer', paragraphs: [] },
  ]);
  assert.equal(total, 1050);
  assert.deepEqual(chapters.map((c) => [c.idx, c.title, c.start, c.words]), [[0, 'Eins', 0, 1000], [1, 'Zwei', 1000, 50]]);
  assert.deepEqual(passages.map((p) => [p.chapter, p.start, p.words]), [[0, 0, 300], [0, 300, 300], [0, 600, 300], [0, 900, 100], [1, 1000, 50]]);
});

test('a very long paragraph is cut at sentence ends', () => {
  const sentence = `${words(39)} `; // 39 words and a full stop
  const { passages } = splitBook([{ title: null, paragraphs: [sentence.repeat(30)] }]);
  assert.ok(passages.length >= 3);
  for (const p of passages) {
    assert.ok(p.words <= 300, `${p.words} words`);
    assert.match(p.text, /\.$/);
  }
});

test('a chapter of 40 000 words becomes four parts', () => {
  const { chapters } = splitBook([{ title: 'Alles', paragraphs: Array.from({ length: 400 }, () => words(100)) }]);
  assert.deepEqual(chapters.map((c) => c.title), ['Alles (1/4)', 'Alles (2/4)', 'Alles (3/4)', 'Alles (4/4)']);
  assert.deepEqual(chapters.map((c) => c.words), [10_200, 10_200, 10_200, 9_400]);
});

test('how far you may see: read books whole, else your position, else the page', () => {
  const total = 10_000;
  assert.equal(readLimit({ status: 'read', current_page: 3, pages: 300 }, null, total), total);
  // Read, and reading it again from a position you set
  assert.equal(readLimit({ status: 'read', current_page: 3, pages: 300 }, 50, total), 50);
  assert.equal(readLimit({ status: 'reading', current_page: 150, pages: 300 }, 2500, total), 2500);
  assert.equal(readLimit({ status: 'reading', current_page: 150, pages: 300 }, null, total), 5000);
  assert.equal(readLimit({ status: 'reading', current_page: 400, pages: 300 }, null, total), total);
  assert.equal(readLimit({ status: 'reading', current_page: 150, pages: null }, null, total), 0);
  assert.equal(readLimit({ status: 'unread' }, null, total), 0);
  assert.equal(readLimit({ status: 'reading' }, 99_999, total), total);
});

test('pages and chapters belonging to a position', () => {
  assert.equal(pageAt(5000, 10_000, 300), 150);
  assert.equal(pageAt(5000, 10_000, null), null);
  const chapters = [{ idx: 0, start: 0, words: 100 }, { idx: 1, start: 100, words: 100 }];
  assert.equal(chapterAt(chapters, 0).idx, 0);
  assert.equal(chapterAt(chapters, 100).idx, 1);
  assert.equal(chapterAt(chapters, 200).idx, 1);
  assert.equal(chapterAt([], 5), null);
  assert.equal(passageRead({ start: 100, words: 100 }, 199), false);
  assert.equal(passageRead({ start: 100, words: 100 }, 200), true);
});

test('full-text queries: every word, at the start of a word; or any of them', () => {
  assert.equal(ftsQuery('Lady  Jessica'), '"lady"* "jessica"*');
  assert.equal(ftsQuery('"Paul" OR NEAR(x) -'), '"paul"* "or"* "near"* "x"*');
  assert.equal(ftsQuery(' … '), null);
  assert.equal(ftsAnyQuery('Wer ist Stilgar?'), '"wer"* OR "ist"* OR "stilgar"*');
});

test('two rankings merged: what is high in both comes first', () => {
  assert.deepEqual(mergeRankings([[1, 2, 3], [3, 1, 4]]), [1, 3, 2, 4]);
  assert.deepEqual(mergeRankings([]), []);
});

test('vectors: stored as bytes and back, the nearest first', () => {
  const v = normalize([3, 4]);
  assert.deepEqual([...v].map((x) => Math.round(x * 10) / 10), [0.6, 0.8]);
  assert.deepEqual([...fromBlob(toBlob(v))], [...v]);
  const items = [{ id: 'a', vector: normalize([1, 0]) }, { id: 'b', vector: normalize([0, 1]) }, { id: 'c', vector: normalize([1, 1]) }];
  assert.deepEqual(nearest(items, normalize([1, 0.1]), 2), ['a', 'c']);
});

test('notes from the chapters read: one person under several names, the latest relationship', () => {
  const { people, terms } = gatherNotes([
    { idx: 0, notes: { characters: [{ name: 'Paul Atreides', otherNames: ['Paul'], note: 'Ein Junge.', relations: [{ to: 'Jessica', relation: 'Sohn' }] }], terms: [{ name: 'Arrakis', kind: 'place', note: 'Ein Wüstenplanet.' }] } },
    { idx: 1, notes: { characters: [{ name: 'Paul', note: 'Besteht die Probe.' }, { name: 'Jessica', note: 'Seine Mutter.' }], terms: [{ name: 'arrakis', kind: 'place', note: 'Auch Dune genannt.' }] } },
    { idx: 2, notes: { characters: [{ name: 'Usul', otherNames: ['Paul Atreides'], note: 'Ein neuer Name.', relations: [{ to: 'Jessica', relation: 'Sohn und Schüler' }] }], terms: [] } },
  ]);
  assert.equal(people.length, 2);
  const paul = people[0];
  assert.equal(paul.name, 'Paul Atreides');
  assert.deepEqual(paul.otherNames, ['Paul', 'Usul']);
  assert.deepEqual(paul.notes.map((n) => n.chapter), [0, 1, 2]);
  assert.deepEqual(paul.relations, [{ to: 'Jessica', relation: 'Sohn und Schüler' }]);
  assert.equal(people[1].firstChapter, 1);
  assert.deepEqual(terms.map((t) => [t.name, t.notes.length]), [['Arrakis', 2]]);
});
