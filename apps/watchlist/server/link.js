// The link API for the other homestack apps, server to server (kit/links.js): over a shared
// Docker network, never through the login proxy, so it comes before the login and the token
// is the key. LINK_TOKEN holds one token per app that may ask (Start's WATCHLIST_LINK_TOKEN),
// separated by spaces.
//
//   GET /api/link/today?user=<username>   Authorization: Bearer <a token from LINK_TOKEN>
//   → { episodes: [{ show_id, show, season, episode, title, air_date, aired, poster, path }] }
//
// Start shows them under "Heute": new episodes of the shows you follow and what airs this week
// (store.linkToday). Watchlist is one library, so `user` doesn't matter. Without LINK_TOKEN the
// endpoint isn't there (404); a missing or wrong token gets a 401.
//
//   GET /api/link/search?q=<text>   the same token
//   → { hits: [{ id, title, detail, path, image? }], more }
//
// Start's search over all the apps: films and series by title and original title, ignoring
// case, accents and umlauts; at most 6, the title starting with q first; more: how many further
// titles match. id: 'film-<id>' or 'series-<id>'; detail: the year and "Film" or "Serie"; image:
// the poster, as above. q from 2 to 100 characters, else a 400 (bad_query).

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink } from './kit/links.js';

// The search text, trimmed: 2 to 100 characters
export function searchQuery(req) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2 || q.length > 100) throw new BadRequest('bad_query');
  return q;
}

// episodes: () => the list for today. search: (q) => { hits, more } (store.searchTitles).
// token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', episodes, search }) {
  const tokens = linkTokens(token, { id: 'watchlist' });
  mountLink(app, '/api/link/today', () => ({ episodes: episodes() }), { tokens });
  mountLink(app, '/api/link/search', (req) => search(searchQuery(req)), { tokens });
}
