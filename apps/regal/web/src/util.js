import { ref } from 'vue';
import { compareText, formatNumber, rememberedRef } from './kit/util.js';
import { lang } from './i18n.js';

export * from './kit/util.js';

// --- statuses ---

// want: you don't have it yet; unread: you have it (on the shelf or in Calibre) and haven't read it
export const STATUSES = ['want', 'unread', 'reading', 'read', 'dropped'];
export const STATUS_ICONS = { want: 'bookmark', unread: 'book', reading: 'book-open', read: 'check', dropped: 'stop' };
export const NOT_STARTED = ['want', 'unread'];
export const FORMATS = ['physical', 'ebook', 'audiobook'];
export const FORMAT_ICONS = { physical: 'book', ebook: 'tablet', audiobook: 'headphones' };
// Read: anything else is faded in the library
export const isDone = (book) => book.status === 'read';
// What the library shows faded (settings, this device): 'off' or 'undone'
export const FADES = ['off', 'undone'];
export const fade = rememberedRef('regal.fade', 'off', { allowed: FADES });

// --- covers ---

export const coverUrl = (book) => (book?.cover_file ? `/covers/${book.cover_file}` : null);
// Book covers are 2:3
export const COVER_SIZE = { width: 600, height: 900 };

// Lower case, without accents and umlauts (Müller → muller, ß → ss), for search matching
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/ß/g, 'ss');

// --- books ---

// Every time you finished a book, for the stats: the read books themselves and their earlier
// reads (GET /api/reads), so a book read twice counts in both years. → [{ book, finished_on, rating }]
export function finishes(books, reads = []) {
  const byId = new Map(books.map((b) => [b.id, b]));
  return [
    ...books.filter((b) => b.status === 'read').map((b) => ({ book: b, finished_on: b.finished_on, rating: b.rating })),
    ...reads.filter((r) => byId.has(r.book_id)).map((r) => ({ book: byId.get(r.book_id), finished_on: r.finished_on, rating: r.rating })),
  ];
}

export const authorsText = (book) => (book?.authors || []).join(', ');
// "Ursula K. Le Guin" → "le guin", "J. R. R. Tolkien" → "tolkien": good enough to sort by
const PARTICLES = new Set(['von', 'van', 'de', 'der', 'le', 'la', 'du', 'di', 'da']);
export function lastName(name) {
  const parts = String(name || '').trim().split(/\s+/);
  let i = parts.length - 1;
  while (i > 0 && PARTICLES.has(parts[i - 1].toLowerCase())) i--;
  return parts.slice(i).join(' ');
}

export const byTitle = (a, b) => compareText(a.title, b.title);
export const byAuthor = (a, b) => compareText(lastName(a.authors[0]), lastName(b.authors[0]))
  || compareText(a.series, b.series) || (a.series_index ?? 0) - (b.series_index ?? 0) || byTitle(a, b);

// "Scheibenwelt 3", "Narnia 2,5"
export const seriesText = (book) => (book?.series ? [book.series, book.series_index != null ? formatNumber(book.series_index, 2) : ''].filter(Boolean).join(' ') : '');

// 0–100 while you are reading and the book's pages are known, else null
export function progressOf(book) {
  if (!book?.pages || book.current_page == null) return null;
  return Math.max(0, Math.min(100, Math.round((book.current_page / book.pages) * 100)));
}

// 'de' → "Deutsch"
export function languageName(code) {
  if (!code) return '';
  try {
    return new Intl.DisplayNames([lang.value], { type: 'language' }).of(code) || code;
  } catch {
    return code;
  }
}

// '9783551551672' → '978-3551551672' (where the hyphens go inside depends on the publisher)
export const formatIsbn = (s) => (s?.length === 13 ? `${s.slice(0, 3)}-${s.slice(3)}` : s);

// A scanned EAN that is a valid ISBN-13 (books start with 978 or 979), else null
export function scannedIsbn(code) {
  const s = String(code || '').replace(/\D/g, '');
  if (!/^97[89]\d{10}$/.test(s)) return null;
  const sum = [...s].reduce((acc, d, i) => acc + Number(d) * (i % 2 ? 3 : 1), 0);
  return sum % 10 === 0 ? s : null;
}

// The last change made on a book's page: { id, book } or { id, deleted: true }.
// The library beside it watches this instead of loading everything again.
export const bookChange = ref(null);

// What Gemini cost, in US dollars as Google bills it: '0,47 $' (three decimals below ten cents)
export function formatCost(usd) {
  const n = Number(usd) || 0;
  return new Intl.NumberFormat(lang.value === 'en' ? 'en-US' : 'de-DE', {
    style: 'currency', currency: 'USD', minimumFractionDigits: n > 0 && n < 0.1 ? 3 : 2, maximumFractionDigits: n > 0 && n < 0.1 ? 3 : 2,
  }).format(n);
}
