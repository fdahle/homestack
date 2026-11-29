// The Lesehilfe's arithmetic: a book cut into passages, where you are in it, how far an answer
// may look, and merging two result lists. No database, no network, so it can be tested on its own.

import { countWords } from './epub.js';

export const PASSAGE_WORDS = 300; // aimed for
const PASSAGE_MAX = 450; // a paragraph longer than this is cut at sentence ends

// A paragraph too long for one passage → pieces of whole sentences
function cutLong(paragraph) {
  const sentences = paragraph.match(/[^.!?…]+(?:[.!?…]+["'»«“”‘’)\]]*\s*|$)/g) || [paragraph];
  const out = [];
  let piece = '';
  for (const s of sentences) {
    if (piece && countWords(piece + s) > PASSAGE_WORDS) {
      out.push(piece.trim());
      piece = '';
    }
    piece += s;
  }
  if (piece.trim()) out.push(piece.trim());
  return out;
}

// A chapter longer than this (a book without a usable table of contents) is cut into parts,
// so summaries stay short and "how far you are" stays precise
const CHAPTER_MAX = 15_000;
const CHAPTER_PART = 10_000;

// A chapter's paragraphs → its passages' texts and lengths
function chapterPassages(paragraphs) {
  const out = [];
  let text = [];
  let count = 0;
  const flush = () => {
    if (text.length) out.push({ text: text.join('\n\n'), words: count });
    text = [];
    count = 0;
  };
  for (const paragraph of paragraphs) {
    const pieces = countWords(paragraph) > PASSAGE_MAX ? cutLong(paragraph) : [paragraph];
    for (const piece of pieces) {
      const n = countWords(piece);
      if (!n) continue;
      if (count && count + n > PASSAGE_WORDS && count >= PASSAGE_WORDS / 3) flush();
      text.push(piece);
      count += n;
    }
  }
  flush();
  return out;
}

// chapters [{ title, paragraphs }] →
// { chapters: [{ idx, title, start, words }], passages: [{ chapter, start, words, text }], words }
// start: the number of words before it in the book. A passage never spans two chapters.
export function splitBook(chapters) {
  const outChapters = [];
  const passages = [];
  let offset = 0;
  for (const c of chapters) {
    const own = chapterPassages(c.paragraphs);
    const total = own.reduce((s, p) => s + p.words, 0);
    if (!total) continue;
    const parts = total > CHAPTER_MAX ? Math.ceil(total / CHAPTER_PART) : 1;
    const size = total / parts;
    let part = 0;
    let inPart = 0;
    const open = () => {
      const title = parts > 1 ? `${c.title || ''}${c.title ? ' ' : ''}(${part + 1}/${parts})` : c.title || null;
      outChapters.push({ idx: outChapters.length, title, start: offset, words: 0 });
    };
    open();
    for (const p of own) {
      if (inPart >= size && part < parts - 1) {
        part++;
        inPart = 0;
        open();
      }
      const chapter = outChapters.at(-1);
      passages.push({ chapter: chapter.idx, start: offset, words: p.words, text: p.text });
      chapter.words += p.words;
      offset += p.words;
      inPart += p.words;
    }
  }
  return { chapters: outChapters, passages, words: offset };
}

// --- where you are ---

// How far into the book (in words) the answers may look.
// book: status, current_page, pages. position: words set in the Lesehilfe, or null (then the page
// counts, or the whole book once you've read it). A position set for a book you've read is you
// reading it again.
export function readLimit(book, position, total) {
  if (position != null) return Math.max(0, Math.min(total, position));
  if (book.status === 'read') return total;
  if (book.current_page > 0 && book.pages > 0) return Math.round(total * Math.min(1, book.current_page / book.pages));
  return 0;
}

// The page that belongs to a position, if the book has a page count
export const pageAt = (position, total, pages) => (pages > 0 && total > 0 ? Math.round(pages * Math.min(1, position / total)) : null);

// The chapter a position is in (the last one if it is at the very end), or null
export function chapterAt(chapters, position) {
  if (!chapters.length) return null;
  return chapters.find((c) => position < c.start + c.words) || chapters.at(-1);
}

// Read up to limit: a passage counts once all of it is, a chapter once its end is
export const passageRead = (p, limit) => p.start + p.words <= limit;
export const chapterRead = (c, limit) => c.start + c.words <= limit;

// --- searching ---

// What you type → a full-text query: every word must appear, at the start of a word
// ("Paul" finds "Pauls"); null when nothing is left to search for
export function ftsQuery(text) {
  const words = String(text || '').match(/[\p{L}\p{N}]+/gu) || [];
  const unique = [...new Set(words.map((w) => w.toLowerCase()))].slice(0, 12);
  return unique.length ? unique.map((w) => `"${w}"*`).join(' ') : null;
}

// Like ftsQuery, but any of the words may appear (for the search terms Gemini suggests)
export function ftsAnyQuery(text) {
  const words = String(text || '').match(/[\p{L}\p{N}]+/gu) || [];
  const unique = [...new Set(words.map((w) => w.toLowerCase()))].filter((w) => w.length > 1).slice(0, 12);
  return unique.length ? unique.map((w) => `"${w}"*`).join(' OR ') : null;
}

// Several ranked lists of ids → one, by reciprocal rank fusion: an id high up in several lists
// comes first. k dampens how much the very top counts.
export function mergeRankings(lists, k = 60) {
  const score = new Map();
  for (const list of lists) {
    list.forEach((id, rank) => score.set(id, (score.get(id) || 0) + 1 / (k + rank + 1)));
  }
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

// --- vectors ---

export const toBlob = (vector) => Buffer.from(new Float32Array(vector).buffer);
export const fromBlob = (blob) => new Float32Array(blob.buffer, blob.byteOffset, blob.byteLength / 4);

export function normalize(vector) {
  const v = Float32Array.from(vector);
  let sum = 0;
  for (const x of v) sum += x * x;
  const length = Math.sqrt(sum) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= length;
  return v;
}

// Both normalized, so the dot product is the cosine
export function similarity(a, b) {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < n; i++) dot += a[i] * b[i];
  return dot;
}

// items [{ id, vector }] → the ids of the top n by similarity to query
export function nearest(items, query, n) {
  return items
    .map((it) => ({ id: it.id, score: similarity(it.vector, query) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((it) => it.id);
}

// --- what Gemini found per chapter, put together up to where you are ---

const key = (name) => String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();

// chapters [{ idx, title, notes: { characters, terms } }] (only the ones you've read, in order) →
// { people: [{ name, otherNames, firstChapter, notes: [{ chapter, note }], relations: [{ to, relation }] }],
//   terms: [{ name, kind, firstChapter, notes: [{ chapter, note }] }] }
// The same person under another known name ("Paul" and "Paul Atreides" listed as other names) is one entry.
export function gatherNotes(chapters) {
  const people = [];
  const peopleBy = new Map();
  const terms = [];
  const termsBy = new Map();
  for (const c of chapters) {
    for (const p of c.notes?.characters || []) {
      if (!p?.name) continue;
      const names = [p.name, ...(p.otherNames || [])].map(key).filter(Boolean);
      let entry = names.map((n) => peopleBy.get(n)).find(Boolean);
      if (!entry) {
        entry = { name: p.name, otherNames: [], firstChapter: c.idx, notes: [], relations: [] };
        people.push(entry);
      }
      for (const n of [p.name, ...(p.otherNames || [])]) {
        const k = key(n);
        if (!k) continue;
        if (k !== key(entry.name) && !entry.otherNames.some((o) => key(o) === k)) entry.otherNames.push(n);
        if (!peopleBy.has(k)) peopleBy.set(k, entry);
      }
      if (p.note) entry.notes.push({ chapter: c.idx, note: p.note });
      for (const r of p.relations || []) {
        if (!r?.to || !r?.relation) continue;
        const existing = entry.relations.find((x) => key(x.to) === key(r.to));
        if (existing) existing.relation = r.relation; // the latest you know
        else entry.relations.push({ to: r.to, relation: r.relation });
      }
    }
    for (const t of c.notes?.terms || []) {
      if (!t?.name) continue;
      let entry = termsBy.get(key(t.name));
      if (!entry) {
        entry = { name: t.name, kind: t.kind || 'thing', firstChapter: c.idx, notes: [] };
        terms.push(entry);
        termsBy.set(key(t.name), entry);
      }
      if (t.note) entry.notes.push({ chapter: c.idx, note: t.note });
    }
  }
  // The ones that come up most first
  people.sort((a, b) => b.notes.length - a.notes.length || a.firstChapter - b.firstChapter);
  terms.sort((a, b) => a.name.localeCompare(b.name));
  return { people, terms };
}
