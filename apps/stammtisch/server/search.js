// Start's search across the apps (GET /api/link/search?q=, server to server): the same matching
// in every app that answers it. Case, accents and umlauts don't count ("muller" finds "Müller",
// "strasse" finds "Straße"). A title that starts with the words comes first, then one with a
// word that starts with them, then one that has them anywhere, then what has them elsewhere
// (a note, an address); within each, the app's own order. At most 6 hits; `more` counts the rest.

export const MAX_HITS = 6;

export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/ß/g, 'ss');

// ?q=: trimmed, 2 to 100 characters, and something left once folded; null if not
export function searchQuery(raw) {
  const q = typeof raw === 'string' ? raw.trim() : '';
  return q.length >= 2 && q.length <= 100 && fold(q).trim() ? q : null;
}

const WORD = /[\p{L}\p{N}]/u;

// How well a title matches the folded query: 0 starts with it, 1 a word starts with it, 2 has it, -1 not
function titleRank(q, title) {
  const t = fold(title);
  let i = t.indexOf(q);
  if (i === 0) return 0;
  const found = i > 0;
  while (i > 0) {
    if (!WORD.test(t[i - 1])) return 1;
    i = t.indexOf(q, i + 1);
  }
  return found ? 2 : -1;
}

// items: in the app's own order. titles(item): the title (or several, as a name and a nickname),
// other(item): the other texts searched, later(item): true for what comes after the rest
// (done, archived) whatever its match, hit(item): what Start gets. → { hits, more }
export function search(q, items, { titles, other = () => [], later = () => false, hit }) {
  const fq = fold(q);
  const found = [];
  items.forEach((item, n) => {
    const ranks = [].concat(titles(item)).map((t) => titleRank(fq, t)).filter((r) => r >= 0);
    const rank = ranks.length ? Math.min(...ranks) : other(item).some((s) => fold(s).includes(fq)) ? 3 : -1;
    if (rank >= 0) found.push({ group: later(item) ? 1 : 0, rank, n, item });
  });
  found.sort((a, b) => a.group - b.group || a.rank - b.rank || a.n - b.n);
  return { hits: found.slice(0, MAX_HITS).map(({ item }) => hit(item)), more: Math.max(0, found.length - MAX_HITS) };
}
