// The link API for the other homestack apps, server to server (kit/links.js): over a shared
// Docker network, never through the login proxy, so it comes before the login and the token
// is the key. LINK_TOKEN holds one token per app that may ask (Fernweh's STAMMTISCH_LINK_TOKEN,
// To-do's STAMMTISCH_LINK_TOKEN, Start's), separated by spaces. Without LINK_TOKEN the
// endpoints aren't there (404); a missing or wrong token gets a 401.
//
//   GET /api/link/people   Authorization: Bearer <a token from LINK_TOKEN>
//   → { people: [{ id, name, nickname, city, address, archived, updated_at }] }
//
// Fernweh puts them on its map; To-do offers their names for "@Anna". Only these fields leave
// Stammtisch this way: no phone numbers, e-mail, birthdays or notes.
//
//   GET /api/link/today   (Start, its overview of the day; ?user= is ignored, there is one library)
//   → { events: [{ id, title, date, time, people, path }], birthdays: [{ id, name, date, age, path }] }
//
// Plans and birthdays of the next 14 days, 8 of each (store.linkToday). For a birthday only
// the day and the age they turn leave Stammtisch, not the birth date; people are first names.
// path opens the event or the friend in Stammtisch.
//
//   GET /api/link/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD   (Termine, the calendar; at most 120 days)
//   → { events: [{ id, title, date, time, detail, kind: 'plan' | 'birthday', age?, path }] }
//   The plans then (detail: who comes, first names) and the birthdays (age: the one they turn).
//
//   GET /api/link/search?q=<text>   (Start, its search across the apps; 2 to 100 characters)
//   → { hits: [{ id, title, detail, path, kind: 'friend' | 'plan' }], more }: friends whose name,
//   nickname or city has the words (detail: the city) and events whose title has them (detail:
//   day and time), no case, accents or umlauts (search.js), at most 6; more counts the rest.
//   Nothing else of a friend: no phone numbers, e-mail, addresses, birthdays or notes.

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink, sameSecret } from './kit/links.js';
import { searchQuery } from './search.js';

export { sameSecret };

// ?from=…&to=… for the calendar: real days, `to` not before `from`, at most 120 days apart
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function range({ from, to } = {}) {
  const ok = (d) => typeof d === 'string' && DAY_RE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (!ok(from) || !ok(to) || to < from || Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 120 * 86_400_000) throw new BadRequest('bad_range');
  return { from, to };
}

// people: () => the list (store.linkPeople). today: () => the overview (store.linkToday).
// calendar: (from, to) => plans and birthdays (store.linkCalendar). search: (q) => the hits
// (store.linkSearch). token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', people, today, calendar, search }) {
  const tokens = linkTokens(token, { id: 'stammtisch' });
  mountLink(app, '/api/link/people', () => ({ people: people() }), { tokens });
  mountLink(app, '/api/link/today', () => today(), { tokens });
  if (calendar) {
    mountLink(app, '/api/link/calendar', (req) => {
      const { from, to } = range(req.query);
      return calendar(from, to);
    }, { tokens });
  }
  if (search) {
    mountLink(app, '/api/link/search', (req) => {
      const q = searchQuery(req.query.q);
      if (!q) throw new BadRequest('bad_query');
      return search(q);
    }, { tokens });
  }
}
