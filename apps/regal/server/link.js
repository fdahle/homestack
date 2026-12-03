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

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink } from './kit/links.js';

// The search text, trimmed: 2 to 100 characters
export function searchQuery(req) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2 || q.length > 100) throw new BadRequest('bad_query');
  return q;
}

// books: () => the list (store.readingNow). search: (q) => { hits, more } (store.searchBooks).
// token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', books, search }) {
  const tokens = linkTokens(token, { id: 'regal' });
  mountLink(app, '/api/link/today', () => ({ books: books() }), { tokens });
  mountLink(app, '/api/link/search', (req) => search(searchQuery(req)), { tokens });
}
