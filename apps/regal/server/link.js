// The link API for the other homestack apps, server to server (kit/links.js): over a shared
// Docker network, never through the login proxy, so it comes before the login and the token
// is the key. LINK_TOKEN holds one token per app that may ask (Start's), separated by spaces.
//
//   GET /api/link/today?user=<name>   Authorization: Bearer <a token from LINK_TOKEN>
//   → { books: [{ id, title, authors, cover, path, progress: { percent, chapter, chapters } | null }] }
//
// Start shows what you're reading on its "Heute". Regal is one library, so user doesn't matter.
// cover and path are Regal's own (/covers/…, /book/<id>): the browser opens them here, with its
// own login. Without LINK_TOKEN the endpoint isn't there (404); a missing or wrong token gets a 401.
//
//   GET /api/link/search?q=<text>   the same token
//   → { hits: [{ id, title, detail, path, image? }], more }
//
// Start's search over all the apps: books by title, author and series, ignoring case, accents
// and umlauts; at most 6, the title starting with q first; more: how many further books match.
// detail: the authors and the series; image: the cover, as above. q from 2 to 100 characters,
// else a 400 (bad_query).
//
//   POST /api/link/page   the same token, body { id, page }
//   → { books, book: { id, title, authors, cover, path, progress, page, pages } }   (books: the
//   card as /today has it, so Start can put it in place; book: the one changed)
//
// Start's quick "Seite …" on a book you're reading: page is a whole number from 0 up to the
// book's pages (when known), else a 400 (bad_page); a book that isn't there or isn't being
// read is a 404 (not_found). It counts as your change, like setting the page in Regal.

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink, mountLinkAction } from './kit/links.js';

// The search text, trimmed: 2 to 100 characters
export function searchQuery(req) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2 || q.length > 100) throw new BadRequest('bad_query');
  return q;
}

// The page from Start's body: a whole number, 0 to 100,000
export function pageInput(body) {
  const { id, page } = body || {};
  if (!Number.isSafeInteger(id) || id < 1) throw new BadRequest('bad_id');
  if (!Number.isInteger(page) || page < 0 || page > 100_000) throw new BadRequest('bad_page');
  return { id, page };
}

// books: () => the list (store.readingNow). search: (q) => { hits, more } (store.searchBooks).
// setPage: (id, page) => the book or null (store.setReadingPage, and the Lesehilfe told).
// token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', books, search, setPage }) {
  const tokens = linkTokens(token, { id: 'regal' });
  mountLink(app, '/api/link/today', () => ({ books: books() }), { tokens });
  mountLink(app, '/api/link/search', (req) => search(searchQuery(req)), { tokens });
  if (setPage) {
    mountLinkAction(app, '/api/link/page', (req) => {
      const { id, page } = pageInput(req.body);
      const book = setPage(id, page);
      if (book) return { books: books(), book };
      req.res.status(404);
      return { error: 'not_found' };
    }, { tokens });
  }
}
