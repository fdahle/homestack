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

import { linkTokens, mountLink } from './kit/links.js';

// games: () => the list (store.playingNow). token: one or more, separated by spaces.
export function mountLinkApi(app, { token = process.env.LINK_TOKEN || '', games }) {
  mountLink(app, '/api/link/today', () => ({ games: games() }), { tokens: linkTokens(token, { id: 'checkpoint' }) });
}
