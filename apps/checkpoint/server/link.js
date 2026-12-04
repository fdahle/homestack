// The link API for the other homestack apps, server to server (kit/links.js): over a shared
// Docker network, never through the login proxy, so it comes before the login and the token
// is the key. LINK_TOKEN holds one token per app that may ask (Start's, Termine's),
// separated by spaces.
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
// Start's search over all the apps: games by name, developer and franchise, ignoring case,
// accents and umlauts; at most 6, the name starting with q first; more: how many further games
// match. detail: the status and the platforms you played it on; image: the cover, as above. q from
// 2 to 100 characters, else a 400 (bad_query).
//
//   GET /api/link/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD   (Termine, the calendar; at most 120 days)
//   → { events: [{ id: 'release-<game id>', title, date, time: null, detail, path }] }
//
// The wishlist games that come out then (only those with a full day; IGDB's "2027" isn't one),
// soonest first. detail: "Erscheint · " and the platforms you want it on, else where it comes
// out. A range that isn't two real days, `to` before `from` or more than 120 days apart is a
// 400 (bad_range).

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink } from './kit/links.js';

// ?from=…&to=… for the calendar: real days, `to` not before `from`, at most 120 days apart
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (d) => {
  const time = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(d); // not 2027-02-30
};
export function range({ from, to } = {}) {
  const ok = (d) => typeof d === 'string' && DAY_RE.test(d) && realDay(d);
  if (!ok(from) || !ok(to) || to < from || Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 120 * 86_400_000) throw new BadRequest('bad_range');
  return { from, to };
}

// The search text, trimmed: 2 to 100 characters
export function searchQuery(req) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2 || q.length > 100) throw new BadRequest('bad_query');
  return q;
}

// games: () => the list (store.playingNow). search: (q) => { hits, more } (store.searchGames).
// calendar: (from, to) => the events (store.wishlistReleases). token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', games, search, calendar }) {
  const tokens = linkTokens(token, { id: 'checkpoint' });
  mountLink(app, '/api/link/today', () => ({ games: games() }), { tokens });
  mountLink(app, '/api/link/search', (req) => search(searchQuery(req)), { tokens });
  if (calendar) {
    mountLink(app, '/api/link/calendar', (req) => {
      const { from, to } = range(req.query);
      return { events: calendar(from, to) };
    }, { tokens });
  }
}
