// The link API for the other homestack apps, server to server (kit/links.js): over a shared
// Docker network, never through the login proxy, so it comes before the login and the token
// is the key. LINK_TOKEN holds one token per app that may ask (Fernweh's STAMMTISCH_LINK_TOKEN,
// To-do's STAMMTISCH_LINK_TOKEN), separated by spaces.
//
//   GET /api/link/people   Authorization: Bearer <a token from LINK_TOKEN>
//   → { people: [{ id, name, nickname, city, address, archived, updated_at }] }
//
// Fernweh puts them on its map; To-do offers their names for "@Anna". Only these fields leave
// Stammtisch: no phone numbers, e-mail, birthdays or notes. Without LINK_TOKEN the endpoint
// isn't there (404); a missing or wrong token gets a 401.

import { linkTokens, mountLink, sameSecret } from './kit/links.js';

export { sameSecret };

// people: () => the list (store.linkPeople). token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', people }) {
  mountLink(app, '/api/link/people', () => ({ people: people() }), { tokens: linkTokens(token) });
}
