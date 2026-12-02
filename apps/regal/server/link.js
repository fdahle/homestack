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

import { linkTokens, mountLink } from './kit/links.js';

// books: () => the list (store.readingNow). token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', books }) {
  mountLink(app, '/api/link/today', () => ({ books: books() }), { tokens: linkTokens(token, { id: 'regal' }) });
}
