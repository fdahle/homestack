// Reading the CSV files Letterboxd and IMDb export, for the import in the settings. No database
// and no network here, so it can be tested on its own; importer.js looks the titles up on TMDB.
//
// Letterboxd (Settings → Import & Export → Export your data, a ZIP of CSV files):
//   diary.csv, reviews.csv   Date, Name, Year, Letterboxd URI, Rating, Rewatch, (Review,) Tags, Watched Date
//   ratings.csv              Date, Name, Year, Letterboxd URI, Rating
//   watched.csv              Date, Name, Year, Letterboxd URI   (seen, no day)
//   watchlist.csv            the same columns, told apart by the file's name
// IMDb (Your ratings / Your watchlist → Export):
//   Const, Your Rating, Date Rated, Title, …, Title Type, …, Year   (ratings: seen; watchlist: Position, Const, …)
//
// → { source: 'letterboxd' | 'imdb', entries: [{ title, year, imdbId?, mode?, status, rating, watches, notes }] }
// status: 'watched' or 'watchlist'; rating 1–10 or null; watches: days ('YYYY-MM-DD'), [] when
// seen without a day; mode only for IMDb ('films' or 'series'; Letterboxd is films only).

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

const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : null);
const year = (v) => (/^\d{4}$/.test(v || '') ? Number(v) : null);
// A rating out of `max` → Watchlist's 1–10
function rating(v, max) {
  const n = Number(v);
  if (!v || !Number.isFinite(n) || n <= 0) return null;
  return Math.min(10, Math.max(1, Math.round((n / max) * 10)));
}

// IMDb's title types: films, series, and what Watchlist leaves out (episodes, games, …)
const FILM_TYPES = ['movie', 'tvmovie', 'short', 'tvshort', 'video', 'tvspecial'];
const SERIES_TYPES = ['tvseries', 'tvminiseries'];

function letterboxd(list, name) {
  const watchlist = /watchlist/i.test(name || '');
  const byFilm = new Map();
  for (const r of list) {
    if (!r.Name) continue;
    const key = `${r.Name.toLowerCase()}|${r.Year}`;
    if (!byFilm.has(key)) byFilm.set(key, { title: r.Name, year: year(r.Year), status: watchlist ? 'watchlist' : 'watched', rating: null, watches: [], notes: null });
    const e = byFilm.get(key);
    // The latest row's rating wins (the diary lists every time you logged it)
    e.rating = rating(r.Rating, 5) ?? e.rating;
    const watched = day(r['Watched Date']);
    if (watched && !e.watches.includes(watched)) e.watches.push(watched);
    if (r.Review && !e.notes) e.notes = r.Review.slice(0, 20_000);
  }
  for (const e of byFilm.values()) e.watches.sort();
  return [...byFilm.values()];
}

function imdb(list) {
  const out = [];
  const skipped = [];
  for (const r of list) {
    const id = /^tt\d{1,10}$/.test(r.Const) ? r.Const : null;
    const type = String(r['Title Type'] || 'movie').toLowerCase().replace(/[^a-z]/g, '');
    const mode = SERIES_TYPES.includes(type) ? 'series' : FILM_TYPES.includes(type) ? 'films' : null;
    if (!id || !mode) {
      skipped.push({ title: r.Title || r.Const || null, reason: id ? 'type' : 'no_id' });
      continue;
    }
    const rated = rating(r['Your Rating'], 10);
    out.push({ imdbId: id, mode, title: r.Title || id, year: year(r.Year), status: rated ? 'watched' : 'watchlist', rating: rated, watches: [], notes: null });
  }
  return { entries: out, skipped };
}

// A Letterboxd or IMDb CSV → the titles in it (see above), or null when it's neither.
// name: the file's name (Letterboxd's watched.csv and watchlist.csv differ only in that).
export function fromCsv(text, name = '') {
  const { columns, list } = records(text);
  if (columns.includes('Letterboxd URI') && columns.includes('Name')) return { source: 'letterboxd', entries: letterboxd(list, name), skipped: [] };
  if (columns.includes('Const') && columns.includes('Title')) return { source: 'imdb', ...imdb(list) };
  return null;
}
