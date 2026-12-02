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

import { linkTokens, mountLink, sameSecret } from './kit/links.js';

export { sameSecret };

// people: () => the list (store.linkPeople). today: () => the overview (store.linkToday).
// token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', people, today }) {
  const tokens = linkTokens(token, { id: 'stammtisch' });
  mountLink(app, '/api/link/people', () => ({ people: people() }), { tokens });
  mountLink(app, '/api/link/today', () => today(), { tokens });
}
