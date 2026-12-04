// The link API for the other homestack apps, server to server (kit/links.js): over a shared
// Docker network, never through the login proxy, so it comes before the login and the token
// is the key. LINK_TOKEN holds one token per app that may ask (Start's WATCHLIST_LINK_TOKEN),
// separated by spaces.
//
//   GET /api/link/today?user=<username>   Authorization: Bearer <a token from LINK_TOKEN>
//   → { episodes: [{ id, show_id, show, season, episode, title, air_date, aired, poster, path }] }
//   id: the episode's own.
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
//
//   POST /api/link/done  { id }    ticks an aired episode seen today ("Gesehen" on Start's card)
//   → the card again, + undo: { id, status }
//   POST /api/link/undo  { undo }  unseen again → the card again
//
// As on the show's page, the series' status may follow (the last episode of an ended show
// finishes it); undo puts it back as it was before the tick (status), whatever the untick did.
// An episode that isn't there, hasn't aired or is already seen gets a 400 (bad_episode).

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink, mountLinkAction } from './kit/links.js';

// The search text, trimmed: 2 to 100 characters
export function searchQuery(req) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2 || q.length > 100) throw new BadRequest('bad_query');
  return q;
}

// episodes: () => the list for today. search: (q) => { hits, more } (store.searchTitles).
// watch: (episodeId, watched) => { from } or null when nothing changed: ticks or unticks it, the
// status following (from: the series' status before). setStatus: (episodeId, status) puts it back.
// token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', episodes, search, watch, setStatus }) {
  const tokens = linkTokens(token, { id: 'watchlist' });
  const card = () => ({ episodes: episodes() });
  mountLink(app, '/api/link/today', card, { tokens });
  mountLink(app, '/api/link/search', (req) => search(searchQuery(req)), { tokens });
  if (!watch) return;

  const episodeId = (v) => (Number.isInteger(v) && v > 0 ? v : null);

  mountLinkAction(app, '/api/link/done', (req) => {
    const id = episodeId(req.body.id);
    const done = id && watch(id, true);
    if (!done) throw new BadRequest('bad_episode');
    return { ...card(), undo: { id, status: done.from } };
  }, { tokens });

  mountLinkAction(app, '/api/link/undo', (req) => {
    const id = episodeId(req.body.undo?.id);
    if (!id) throw new BadRequest('bad_episode');
    watch(id, false);
    if (typeof req.body.undo.status === 'string') setStatus(id, req.body.undo.status);
    return card();
  }, { tokens });
}
