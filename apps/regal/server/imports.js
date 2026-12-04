// Reading the CSV files Goodreads and The StoryGraph export, for the import in the settings.
// No database and no network here, so it can be tested on its own; server.js adds the books.
//
// Goodreads (My Books → Import and export → Export Library):
//   Title, Author, Additional Authors, ISBN, ISBN13, My Rating, Publisher, Binding, Number of Pages,
//   Year Published, Original Publication Year, Date Read, Date Added, Bookshelves,
//   Exclusive Shelf, My Review, Read Count, Owned Copies
//   ISBNs come as ="0123456789"; a series sits in the title: "Title (Series, #2)".
// The StoryGraph (Manage account → Export StoryGraph library):
//   Title, Authors, Contributors, ISBN/UID, Format, Read Status, Date Added, Last Date Read,
//   Dates Read ("2024/01/02-2024/01/20, …"), Read Count, Star Rating, Review, Tags, Owned?
//
// → { source: 'goodreads' | 'storygraph', books: [{ title, authors, isbns, series, seriesIndex,
//     publisher, pages, year, status, format, rating, startedOn, finishedOn, notes, tags,
//     reads: [{ startedOn, finishedOn }] }] }
// The fields are as cleanBookInput (books.js) takes them; reads: the earlier times you read it.

// RFC 4180: commas, quotes doubled inside quoted fields, line breaks inside them. → rows of strings
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const s = String(text ?? '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim()));
}

// Rows as objects by the header's names
function records(text) {
  const [header, ...rows] = parseCsv(text);
  if (!header) return { columns: [], list: [] };
  const columns = header.map((h) => h.trim());
  return { columns, list: rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, (r[i] ?? '').trim()]))) };
}

// '2024/01/31' or '2024-01-31' → '2024-01-31'; anything else null
function day(v) {
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(String(v ?? '').trim());
  if (!m) return null;
  const out = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return Number.isNaN(Date.parse(`${out}T00:00:00Z`)) ? null : out;
}
const whole = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : null);
// Stars out of 5 (halves and quarters too) → Regal's 1–10; 0 means not rated
function stars(v) {
  const n = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.min(10, Math.round(n * 2))) : null;
}
// ="0345391802" → 0345391802
const isbn = (v) => String(v ?? '').replace(/^="?|"$/g, '').replace(/[^0-9Xx]/g, '');
const names = (...values) => values.flatMap((v) => String(v ?? '').split(/\s*,\s*/)).map((s) => s.trim()).filter(Boolean);

// "The Way of Kings (The Stormlight Archive, #1)" → title, series, index
export function splitSeries(title) {
  const m = /^(.*\S)\s+\(([^()]+?),?\s+#(\d+(?:\.\d+)?)\)$/.exec(String(title ?? '').trim());
  if (!m) return { title: String(title ?? '').trim(), series: null, seriesIndex: null };
  return { title: m[1], series: m[2].trim(), seriesIndex: Number(m[3]) };
}

// How you have it: a binding or a StoryGraph format → 'physical' | 'ebook' | 'audiobook' | null
function format(v) {
  const s = String(v ?? '').toLowerCase();
  if (!s) return null;
  if (/audio|hörbuch|mp3/.test(s)) return 'audiobook';
  if (/kindle|ebook|e-book|digital|epub|nook|kobo/.test(s)) return 'ebook';
  if (/paperback|hardcover|hardback|mass market|print|board|library binding|taschenbuch|gebunden/.test(s)) return 'physical';
  return null;
}

// Shelves that are a status, not a tag
const STATUS_SHELVES = new Set(['read', 'currently-reading', 'to-read', 'did-not-finish', 'dnf', 'paused']);

function goodreads(list) {
  return list.filter((r) => r.Title).map((r) => {
    const { title, series, seriesIndex } = splitSeries(r.Title);
    const shelf = r['Exclusive Shelf'] || 'to-read';
    const owned = whole(r['Owned Copies']) > 0;
    const status = { read: 'read', 'currently-reading': 'reading', 'did-not-finish': 'dropped', dnf: 'dropped' }[shelf] || (owned ? 'unread' : 'want');
    const count = whole(r['Read Count']) || 0;
    return {
      title,
      authors: names(r.Author, r['Additional Authors']),
      isbns: [isbn(r.ISBN13), isbn(r.ISBN)].filter(Boolean),
      series,
      seriesIndex,
      publisher: r.Publisher || null,
      pages: whole(r['Number of Pages']) || null,
      year: whole(r['Original Publication Year']) || whole(r['Year Published']) || null,
      status,
      format: format(r.Binding),
      rating: stars(r['My Rating']),
      startedOn: null,
      finishedOn: status === 'read' ? day(r['Date Read']) : null,
      notes: r['My Review'] || null,
      tags: names(r.Bookshelves).filter((s) => !STATUS_SHELVES.has(s) && s !== shelf),
      // Goodreads keeps only the last date: the times before come without one
      reads: Array.from({ length: status === 'read' ? Math.max(0, Math.min(count, 20) - 1) : 0 }, () => ({ startedOn: null, finishedOn: null })),
    };
  });
}

function storygraph(list) {
  return list.filter((r) => r.Title).map((r) => {
    const { title, series, seriesIndex } = splitSeries(r.Title);
    const owned = /^yes$/i.test(r['Owned?'] || '');
    const status = { read: 'read', 'currently-reading': 'reading', 'did-not-finish': 'dropped', paused: 'reading' }[r['Read Status']] || (owned ? 'unread' : 'want');
    // "2023/01/02-2023/01/20, 2024/03/01-2024/03/09": every time you read it, the last one is now
    const runs = String(r['Dates Read'] || '').split(/\s*,\s*/).filter(Boolean).map((run) => {
      const [from, to] = run.split('-').map(day);
      return { startedOn: from ?? null, finishedOn: to ?? (run.includes('-') ? null : from ?? null) };
    }).filter((x) => x.startedOn || x.finishedOn)
      .sort((a, b) => (a.finishedOn || a.startedOn).localeCompare(b.finishedOn || b.startedOn));
    const last = status === 'read' || status === 'dropped' ? runs.pop() : null;
    const isbns = /^[0-9Xx-]{10,17}$/.test(r['ISBN/UID'] || '') ? [isbn(r['ISBN/UID'])] : [];
    return {
      title,
      authors: names(r.Authors),
      isbns,
      series,
      seriesIndex,
      publisher: null,
      pages: null,
      year: null,
      status,
      format: format(r.Format),
      rating: stars(r['Star Rating']),
      startedOn: last?.startedOn ?? (status === 'reading' ? runs.at(-1)?.startedOn ?? null : null),
      finishedOn: last?.finishedOn ?? (status === 'read' ? day(r['Last Date Read']) : null),
      notes: r.Review || null,
      tags: names(r.Tags),
      reads: status === 'read' || status === 'dropped' ? runs : [],
    };
  });
}

// The file, told apart by its columns. An unknown one is an error (bad_file).
export function readExport(text) {
  const { columns, list } = records(text);
  const has = (...names) => names.every((n) => columns.includes(n));
  if (has('Title', 'Author', 'Exclusive Shelf')) return { source: 'goodreads', books: goodreads(list) };
  if (has('Title', 'Authors', 'Read Status')) return { source: 'storygraph', books: storygraph(list) };
  throw Object.assign(new Error('bad_file'), { code: 'bad_file' });
}
