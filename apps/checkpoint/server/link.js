// The link API for the other homestack apps, server to server (kit/links.js): over a shared
// Docker network, never through the login proxy, so it comes before the login and the token
// is the key. LINK_TOKEN holds one token per app that may ask (Start's), separated by spaces.
//
//   GET /api/link/today?user=<name>   Authorization: Bearer <a token from LINK_TOKEN>
//   → { games: [{ id, name, cover, path, last_played: 'YYYY-MM-DD' | null }] }
//
// Start shows what you're playing on its "Heute". Checkpoint is one library, so user doesn't
// matter. cover and path are Checkpoint's own (/covers/…, /game/<id>): the browser opens them
// here, with its own login. Without LINK_TOKEN the endpoint isn't there (404); a missing or wrong
// token gets a 401.
//
//   GET /api/link/search?q=<text>   the same token
//   → { hits: [{ id, title, detail, path, image? }], more }
//
// Start's search over all the apps: games by name, ignoring case, accents and umlauts; at most
// 6, the name starting with q first; more: how many further games match. detail: the status and
// the platforms you played it on; image: the cover, as above. q from 2 to 100 characters, else
// a 400 (bad_query).

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink } from './kit/links.js';

// The search text, trimmed: 2 to 100 characters
export function searchQuery(req) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2 || q.length > 100) throw new BadRequest('bad_query');
  return q;
}

// games: () => the list (store.playingNow). search: (q) => { hits, more } (store.searchGames).
// token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', games, search }) {
  const tokens = linkTokens(token, { id: 'checkpoint' });
  mountLink(app, '/api/link/today', () => ({ games: games() }), { tokens });
  mountLink(app, '/api/link/search', (req) => search(searchQuery(req)), { tokens });
}
