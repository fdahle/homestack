// "Heute": a few things from each of the other apps, asked server to server over the shared
// Docker network with a token (kit/links.js), never through nginx or Authelia.
//
//   TODO_LINK_TOKEN=<a token from To-do's LINK_TOKEN>        TODO_URL=http://todo:3000 (the default)
//   STAMMTISCH_LINK_TOKEN=…   WATCHLIST_LINK_TOKEN=…   REGAL_LINK_TOKEN=…   CHECKPOINT_LINK_TOKEN=…
//
// An app without a token isn't asked. Each answers GET /api/link/today?user=<name> with its own
// shape (its README says which); Start passes the answers on as they are and the page draws them.
// One slow or broken app doesn't hold up the rest: each gets a few seconds, then shows as unreachable.
// Why it failed goes to the log only: the message names internal addresses and the token setup.

import { askLink, linkTarget } from './kit/links.js';

// In the order the page shows them. The container names are the apps' own (their docker-compose.yml).
export const SOURCES = [
  { id: 'todo', prefix: 'TODO', name: 'To-do' },
  { id: 'stammtisch', prefix: 'STAMMTISCH', name: 'Stammtisch' },
  { id: 'watchlist', prefix: 'WATCHLIST', name: 'Watchlist' },
  { id: 'regal', prefix: 'REGAL', name: 'Regal' },
  { id: 'checkpoint', prefix: 'CHECKPOINT', name: 'Checkpoint' },
];

// The apps set up for "Heute": a token is enough, the address defaults to the container's
export function todayTargets(env = process.env) {
  return SOURCES.map((s) => {
    const target = linkTarget(s.prefix, s.name, { ...env, [`${s.prefix}_URL`]: env[`${s.prefix}_URL`] || `http://${s.id}:3000` });
    return { ...s, target };
  }).filter((s) => s.target.enabled);
}

// → [{ app, data }] or [{ app, error: 'unreachable' }], one per app set up, in SOURCES order
export async function askToday(targets, username, { fetch, timeoutMs = 5000 } = {}) {
  const path = `/api/link/today?user=${encodeURIComponent(username)}`;
  return Promise.all(targets.map(async ({ id, target }) => {
    try {
      return { app: id, data: await askLink(target, path, { fetch, timeoutMs }) };
    } catch (err) {
      console.warn(`Heute: ${err.message}`);
      return { app: id, error: 'unreachable' };
    }
  }));
}
