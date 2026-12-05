// The link API for the other homestack apps, server to server (kit/links.js): over a shared
// Docker network, never through the login proxy, so it comes before the login and the token
// is the key. LINK_TOKEN holds one token per app that may ask (Fernweh's and To-do's
// CONTACTS_LINK_TOKEN, Start's, Calendar's), separated by spaces; without it the token derived
// from HOMESTACK_LINK_SECRET for "contacts". Without either the endpoints aren't there (404); a
// missing or wrong token gets a 401.
//
//   GET /api/link/people   Authorization: Bearer <a token from LINK_TOKEN>
//   → { people: [{ id, name, nickname, city, address, archived, updated_at }] }
//
// Fernweh puts them on its map; To-do offers their names for "@Anna"; Stammbaum links a
// relative to them. Only these fields leave Contacts this way: no phone numbers, e-mail,
// birthdays or notes.
//
// Start and Calendar have a work and a private side: today, calendar and search take
// ?mode=work|private (store.MODES; anything else or none: everything). work: only colleagues
// (relation 'colleague') and the plans with at least one colleague; private: everyone else and
// the plans with at least one person who isn't a colleague, or with nobody.
//
//   GET /api/link/today[?mode=]   (Start, its overview of the day; ?user= is ignored, there is one notebook)
//   → { events: [{ id, title, date, end_date?, time, people, path }], birthdays: [{ id, name, date, age, path }],
//       open: [{ id, title, date, end_date?, time, people, path }] }
//
// Plans and birthdays of the next 14 days, 8 of each (store.linkToday), and up to 5 plans of the
// last 30 days whose (last) day has passed without an answer to "did it happen?" (open, the
// latest first). For a birthday only the day and the age they turn leave Contacts, not the birth
// date; people are first names. path opens the event or the person in Contacts.
//
//   POST /api/link/settle   { id, status: 'done' | 'cancelled' }   (Start's buttons on an open plan)
//   → { id, title, status }; 400 { error: 'bad_status' } for another status, 400 { error: 'not_found' }
//   when there is no such plan or it isn't open (still ahead, or already answered).
//
//   GET /api/link/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD[&mode=]   (Calendar; at most 120 days)
//   → { events: [{ id, title, date, end_date?, time, detail, kind: 'plan' | 'birthday', age?, path }] }
//   The plans then (detail: who comes, first names) and the birthdays (age: the one they turn).
//
//   GET /api/link/search?q=<text>[&mode=]   (Start, its search across the apps; 2 to 100 characters)
//   → { hits: [{ id, title, detail, path, kind: 'friend' | 'plan' }], more }: people whose name or
//   nickname (first) or company, role or city has the words (detail: role and company, else the
//   city) and events whose title has them (detail: day and time), no case, accents or umlauts
//   (search.js), at most 6; more counts the rest. Nothing else of a person: no phone numbers,
//   e-mail, addresses, birthdays, facts or notes.

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink, mountLinkAction, sameSecret } from './kit/links.js';
import { searchQuery } from './search.js';

export { sameSecret };

// ?from=…&to=… for the calendar: real days, `to` not before `from`, at most 120 days apart
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function range({ from, to } = {}) {
  const ok = (d) => typeof d === 'string' && DAY_RE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (!ok(from) || !ok(to) || to < from || Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 120 * 86_400_000) throw new BadRequest('bad_range');
  return { from, to };
}

// ?mode=work|private, else '' (everything)
export const linkMode = (value) => (value === 'work' || value === 'private' ? value : '');

// people: () => the list (store.linkPeople). today: ({ mode }) => the overview (store.linkToday).
// calendar: (from, to, { mode }) => plans and birthdays (store.linkCalendar). search: (q, { mode })
// => the hits (store.linkSearch). settle: (id, status) => the plan answered, or null
// (store.settlePlan). token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', people, today, calendar, search, settle }) {
  const tokens = linkTokens(token, { id: 'contacts' });
  mountLink(app, '/api/link/people', () => ({ people: people() }), { tokens });
  mountLink(app, '/api/link/today', (req) => today({ mode: linkMode(req.query.mode) }), { tokens });
  if (calendar) {
    mountLink(app, '/api/link/calendar', (req) => {
      const { from, to } = range(req.query);
      return calendar(from, to, { mode: linkMode(req.query.mode) });
    }, { tokens });
  }
  if (search) {
    mountLink(app, '/api/link/search', (req) => {
      const q = searchQuery(req.query.q);
      if (!q) throw new BadRequest('bad_query');
      return search(q, { mode: linkMode(req.query.mode) });
    }, { tokens });
  }
  if (settle) {
    mountLinkAction(app, '/api/link/settle', (req) => {
      const { status } = req.body;
      const id = Number(req.body.id); // 12 or "12"
      if (status !== 'done' && status !== 'cancelled') throw new BadRequest('bad_status');
      const plan = Number.isSafeInteger(id) && id > 0 ? settle(id, status) : null;
      if (!plan) throw new BadRequest('not_found');
      return plan;
    }, { tokens });
  }
}
