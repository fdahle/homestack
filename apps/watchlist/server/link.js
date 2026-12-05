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
//   GET /api/link/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD   (Termine, the calendar; at most 120 days)
//   → { events: [{ id, title, date, time: null, detail, kind: 'episode' | 'film', path }] }
//
// The unseen episodes of the shows you follow on the day they air (id 'ep-<episode id>', title:
// the show, detail: "S2 E3 · its name"), and the films on your watchlist on the day they come out,
// where TMDB knows the day (id 'film-<id>', detail: "Film · the director"), by day (store.linkCalendar).
// path opens the show or film here. A range that isn't two real days at most 120 days apart gets
// a 400 (bad_range).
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

// ?from=…&to=… for the calendar: real days, `to` not before `from`, at most 120 days apart
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function calendarRange({ from, to } = {}) {
  const ok = (d) => {
    if (typeof d !== 'string' || !DAY_RE.test(d)) return false;
    const ms = Date.parse(`${d}T00:00:00Z`);
    return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === d;
  };
  if (!ok(from) || !ok(to) || to < from || Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 120 * 86_400_000) {
    throw new BadRequest('bad_range');
  }
  return { from, to };
}

// episodes: () => the list for today. calendar: (from, to) => { events } (store.linkCalendar).
// search: (q) => { hits, more } (store.searchTitles).
// watch: (episodeId, watched) => { from } or null when nothing changed: ticks or unticks it, the
// status following (from: the series' status before). setStatus: (episodeId, status) puts it back.
// token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', episodes, calendar, search, watch, setStatus }) {
  const tokens = linkTokens(token, { id: 'watchlist' });
  const card = () => ({ episodes: episodes() });
  mountLink(app, '/api/link/today', card, { tokens });
  if (calendar) {
    mountLink(app, '/api/link/calendar', (req) => {
      const { from, to } = calendarRange(req.query);
      return calendar(from, to);
    }, { tokens });
  }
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
