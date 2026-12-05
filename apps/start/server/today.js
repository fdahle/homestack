// "Heute": a few things from each of the other apps, asked server to server over the shared
// Docker network with a token (kit/links.js), never through nginx or Authelia.
//
//   TODO_LINK_TOKEN=<a token from To-do's LINK_TOKEN>        TODO_URL=http://todo:3000 (the default)
//   CONTACTS_LINK_TOKEN=…   WATCHLIST_LINK_TOKEN=…   REGAL_LINK_TOKEN=…   CHECKPOINT_LINK_TOKEN=…
//   NOTIZBUCH_LINK_TOKEN=…   FERNWEH_LINK_TOKEN=…   STAPEL_LINK_TOKEN=…   BACKLOG_LINK_TOKEN=…   PULS_LINK_TOKEN=…
//   STAMMBAUM_LINK_TOKEN=…
//
// An app without a token isn't asked. Each answers GET /api/link/today?user=<name> with its own
// shape (its README says which); Start passes the answers on as they are and the page draws them.
// One slow or broken app doesn't hold up the rest: each gets a few seconds, then shows as unreachable.
// Why it failed goes to the log only: the message names internal addresses and the token setup.
//
// Some cards also write: Puls's logs a meal, ticks a habit, enters the weight; To-do's takes a
// new task and a tick, Notizbuch's a new note; Backlog's and Stapel's mark a post or an issue read,
// Watchlist's an aired episode seen. Those go the same way as POST /api/link/<action>
// (ACTIONS lists which), and the app answers with its card again.
//
// To-do and Notizbuch have areas ("Zuhause", "Arbeit"): in work mode Start asks them with
// ?area=<name> (prefs.js), and passes the same area along with what it writes there. Calendar and
// Contacts are asked with ?mode=private|work: Calendar's calendars of that side, Contacts' colleagues
// at work and everyone else in private.

import { askLink, linkTarget } from './kit/links.js';

// In the order the page shows them. The container names are the apps' own (their docker-compose.yml).
export const SOURCES = [
  { id: 'calendar', prefix: 'CALENDAR', name: 'Calendar' },
  { id: 'todo', prefix: 'TODO', name: 'To-do' },
  { id: 'notizbuch', prefix: 'NOTIZBUCH', name: 'Notizbuch' },
  { id: 'contacts', prefix: 'CONTACTS', name: 'Contacts' },
  { id: 'stammbaum', prefix: 'STAMMBAUM', name: 'Stammbaum' },
  { id: 'fernweh', prefix: 'FERNWEH', name: 'Fernweh' },
  { id: 'watchlist', prefix: 'WATCHLIST', name: 'Watchlist' },
  { id: 'regal', prefix: 'REGAL', name: 'Regal' },
  { id: 'stapel', prefix: 'STAPEL', name: 'Stapel' },
  { id: 'checkpoint', prefix: 'CHECKPOINT', name: 'Checkpoint' },
  { id: 'backlog', prefix: 'BACKLOG', name: 'Backlog' },
  { id: 'puls', prefix: 'PULS', name: 'Puls' },
];

// The apps set up for "Heute": a token is enough, the address defaults to the container's
// Contacts was Stammtisch: its old STAMMTISCH_LINK_TOKEN (and STAMMTISCH_URL) still work, at the
// contacts container unless that says otherwise.
export function todayTargets(env = process.env) {
  const targetOf = (prefix, name) => linkTarget(prefix, name, { ...env, [`${prefix}_URL`]: env[`${prefix}_URL`] || `http://${prefix.toLowerCase()}:3000` });
  return SOURCES.map((s) => {
    let target = targetOf(s.prefix, s.name);
    if (s.id === 'contacts' && !target.enabled && env.STAMMTISCH_LINK_TOKEN) {
      target = linkTarget('STAMMTISCH', s.name, { ...env, STAMMTISCH_URL: env.STAMMTISCH_URL || env.CONTACTS_URL || 'http://contacts:3000' });
    }
    return { ...s, target };
  }).filter((s) => s.target.enabled);
}

// The apps that are asked with ?mode= (and take `mode` in what is written there)
export const MODE_APPS = ['calendar', 'contacts'];

// The apps that know areas, and take ?area= (and `area` in what is written there)
export const AREA_APPS = ['todo', 'notizbuch'];

// → [{ app, data }] or [{ app, error: 'unreachable' }], one per app set up, in SOURCES order.
// area: the area To-do and Notizbuch are asked for ('' for all). mode: private or work, for
// Calendar and Contacts (MODE_APPS; without it all of theirs).
export async function askToday(targets, username, { fetch, timeoutMs = 5000, area = '', mode = '' } = {}) {
  const path = `/api/link/today?user=${encodeURIComponent(username)}`;
  const withArea = area ? `${path}&area=${encodeURIComponent(area)}` : path;
  const withMode = mode ? `${path}&mode=${encodeURIComponent(mode)}` : path;
  const pathFor = (id) => (AREA_APPS.includes(id) ? withArea : MODE_APPS.includes(id) ? withMode : path);
  return Promise.all(targets.map(async ({ id, target }) => {
    try {
      return { app: id, data: await askLink(target, pathFor(id), { fetch, timeoutMs }) };
    } catch (err) {
      console.warn(`Heute: ${err.message}`);
      return { app: id, error: 'unreachable' };
    }
  }));
}

// What the page may do in an app's card: app → its actions (POST /api/link/<action> there)
export const ACTIONS = { puls: ['meal', 'habit', 'weight'], todo: ['task', 'done', 'undo'], notizbuch: ['note'], calendar: ['event'], backlog: ['done', 'undo'], stapel: ['done', 'undo'], watchlist: ['done', 'undo'], regal: ['page'], contacts: ['settle'] };

export class ActionError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

// → { app, data }: the app's card after the change. Throws ActionError: 404 for an action that
// isn't listed (or an app not set up), 400 with the app's own code when it said no, 502 otherwise.
export async function actToday(targets, app, action, body, username, { fetch, timeoutMs = 15_000 } = {}) {
  // Own keys only: "constructor" or "__proto__" from the address would find Object's (a 500)
  const source = Object.hasOwn(ACTIONS, app) && ACTIONS[app].includes(action) ? targets.find((t) => t.id === app) : null;
  if (!source) throw new ActionError(404, 'not_found');
  try {
    const data = await askLink(source.target, `/api/link/${action}?user=${encodeURIComponent(username)}`, { body, fetch, timeoutMs });
    return { app, data };
  } catch (err) {
    if (err.status >= 400 && err.status < 500 && err.status !== 401 && err.code) throw new ActionError(400, err.code);
    console.warn(`Heute (${action}): ${err.message}`);
    throw new ActionError(502, 'unreachable');
  }
}
