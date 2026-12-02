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

import { linkTokens, mountLink } from './kit/links.js';

// episodes: () => the list for today. token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', episodes }) {
  mountLink(app, '/api/link/today', () => ({ episodes: episodes() }), { tokens: linkTokens(token, { id: 'watchlist' }) });
}
