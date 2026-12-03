// Copied from kit/server/links.js by kit/sync.mjs. Change it there, not here.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// The other homestack apps this server knows of, so its pages can link to them: the app
// switcher in the settings, "Als Aufgabe" in Notizbuch, "Als Notiz" in To-do. None of it
// shows unless the app is listed, so every app still works on its own.
//
//   HOMESTACK_APPS="todo=https://tasks.example.org notizbuch=https://notes.example.org"
//
// Names and addresses, separated by spaces, commas or new lines. Unknown names and addresses
// that aren't http(s) are left out (with a warning). The list may include the app itself:
// its pages leave out their own address. It goes to the browser with GET /api/me, so it holds
// public addresses only, never a token.

export const APP_IDS = ['backlog', 'checkpoint', 'fernweh', 'notizbuch', 'puls', 'regal', 'stammbaum', 'stammtisch', 'stapel', 'start', 'termine', 'todo', 'watchlist'];

export function parseApps(value = '', warn = console.warn) {
  const out = [];
  for (const entry of String(value).split(/[\s,]+/).filter(Boolean)) {
    const [id, ...rest] = entry.split('=');
    const raw = rest.join('=');
    const name = id.trim().toLowerCase();
    if (!APP_IDS.includes(name)) {
      warn(`HOMESTACK_APPS: "${id}" isn't a homestack app (${APP_IDS.join(', ')}); left out.`);
      continue;
    }
    let url;
    try {
      url = new URL(raw);
    } catch {
      url = null;
    }
    if (!url || !['http:', 'https:'].includes(url.protocol)) {
      warn(`HOMESTACK_APPS: "${raw}" for ${name} is not an http(s) address; left out.`);
      continue;
    }
    if (out.some((a) => a.id === name)) continue;
    out.push({ id: name, url: url.origin + url.pathname.replace(/\/+$/, '') });
  }
  return out;
}

let cached = null;
export const homestackApps = () => (cached ??= parseApps(process.env.HOMESTACK_APPS));

// --- server to server: one app reading another's data ---
//
// Some links need the other app's data, not just its address: To-do asks Stammtisch for your
// friends' names, Stammtisch asks To-do for the tasks about a friend, Fernweh asks Stammtisch
// for addresses. Those go container to container over the shared Docker network (never through
// nginx or Authelia), with a secret token:
//
//   the app asked:   LINK_TOKEN="<one token per app that may ask, separated by spaces>"
//   the app asking:  <APP>_URL=http://<container>:3000   <APP>_LINK_TOKEN=<its token>
//
// Without a token the link routes aren't there (404); a missing or wrong token gets a 401.
// They come before the login, so the token is the only key: make it long (openssl rand -hex 32).
//
// On a server that runs several apps, one secret in homestack.env does instead, for all of them:
//
//   HOMESTACK_LINK_SECRET=<openssl rand -hex 32>
//
// Each app's token is derived from it (linkToken: the same secret and app name give the same
// token on both sides), and an app listed in HOMESTACK_APPS is asked at its container,
// http://<app>:3000. So a new app needs no token of its own. An app's own LINK_TOKEN,
// <APP>_LINK_TOKEN and <APP>_URL still win, e.g. for an app that runs on its own.

const digest = (s) => createHash('sha256').update(String(s)).digest();
// Same length either way, so the comparison takes the same time whatever was sent
export const sameSecret = (a, b) => timingSafeEqual(digest(a), digest(b));

// The token an app is asked with, derived from HOMESTACK_LINK_SECRET
export const linkToken = (secret, id) => createHmac('sha256', String(secret)).update(`homestack-link:${id}`).digest('hex');
const linkSecret = (env) => String(env.HOMESTACK_LINK_SECRET || '').trim();

// The tokens this app (`id`) is asked with: its own LINK_TOKEN (one or more, separated by
// spaces), else the one derived from HOMESTACK_LINK_SECRET, else none (the routes are off)
export function linkTokens(value = process.env.LINK_TOKEN, { id, env = process.env } = {}) {
  const own = String(value || '').split(/[\s,]+/).filter(Boolean);
  if (own.length || !id) return own;
  const secret = linkSecret(env);
  return secret ? [linkToken(secret, id)] : [];
}

// The token check and the answer, for GET and POST alike
function linkRoute(tokens, handler) {
  return async (req, res, next) => {
    if (!tokens.length) return res.status(404).json({ error: 'not_found' });
    const [, given] = /^Bearer\s+(\S+)\s*$/i.exec(req.get('authorization') || '') || [];
    // Every token is compared, so the time taken doesn't say which one nearly matched
    const ok = Boolean(given) && tokens.map((t) => sameSecret(given, t)).includes(true);
    if (!ok) return res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'wrong_token' });
    try {
      res.set('Cache-Control', 'no-store').json(await handler(req));
    } catch (err) {
      next(err);
    }
  };
}

// GET `path` for other apps: handler(req) → the JSON answer (may be async; throw for a 4xx/5xx).
// `id` is this app's name (APP_IDS), for the token from HOMESTACK_LINK_SECRET.
export function mountLink(app, path, handler, { id, tokens = linkTokens(undefined, { id }) } = {}) {
  app.get(path, linkRoute(tokens, handler));
}

// POST `path` for other apps that write here (Start logging a meal in Puls): the same token,
// a small JSON body (req.body, {} without one). handler(req) → the JSON answer, as for GET.
// The app's own checks apply: throw a BadRequest for what it can't take.
export function mountLinkAction(app, path, handler, { id, tokens = linkTokens(undefined, { id }) } = {}) {
  app.post(path, linkRoute(tokens, (req) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
    return handler(req);
  }));
}

// Another app to ask: { enabled, name, url, token } from <PREFIX>_URL and <PREFIX>_LINK_TOKEN;
// with HOMESTACK_LINK_SECRET, an app listed in HOMESTACK_APPS (the prefix is its name in capitals)
// is asked at its container with the derived token, unless those two say otherwise
export function linkTarget(prefix, name, env = process.env) {
  const id = prefix.toLowerCase();
  const secret = linkSecret(env);
  const listed = Boolean(secret) && parseApps(env.HOMESTACK_APPS, () => {}).some((a) => a.id === id);
  const url = String(env[`${prefix}_URL`] || (listed ? `http://${id}:3000` : '')).trim().replace(/\/+$/, '');
  const token = String(env[`${prefix}_LINK_TOKEN`] || (listed ? linkToken(secret, id) : '')).trim();
  return { enabled: Boolean(url && token), name, url, token };
}

// Asks it: GET url + path → its JSON, or POST with `body` (sent as JSON). Throws an Error that
// says what's wrong in plain words; when the app said no (4xx), the error carries its status
// and code (err.status, err.code: "bad_text"), so the asking app can pass that on.
export async function askLink(target, path, { fetch = globalThis.fetch, timeoutMs = 10_000, body } = {}) {
  const post = body !== undefined;
  if (!target.enabled) throw new Error(`${target.name} isn't set up (${target.name.toUpperCase().replace(/[^A-Z]/g, '')}_URL, …_LINK_TOKEN).`);
  let res;
  try {
    res = await fetch(`${target.url}${path}`, {
      method: post ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${target.token}`, Accept: 'application/json', ...(post ? { 'Content-Type': 'application/json' } : {}) },
      ...(post ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(`${target.name} can't be reached at ${target.url} (${err.cause?.code || err.name || err.message})`, { cause: err });
  }
  if (res.status === 401) throw new Error(`${target.name} rejected the link token: it isn't in its LINK_TOKEN (or the two apps have different HOMESTACK_LINK_SECRETs).`);
  if (res.status === 404 && !res.headers.get('content-type')?.includes('json')) throw new Error(`${target.name} answered 404: wrong address?`);
  let data = null;
  try {
    data = await res.json();
  } catch {
    // below
  }
  if (res.status === 404 && data?.error === 'not_found') throw new Error(`${target.name} has no LINK_TOKEN (or HOMESTACK_LINK_SECRET) set up, or is too old for this link.`);
  if (!res.ok) {
    const code = typeof data?.error === 'string' ? data.error : null;
    throw Object.assign(new Error(`${target.name} answered with HTTP ${res.status}${code ? ` (${code})` : ''}.`), { status: res.status, code });
  }
  if (data === null) throw new Error(`${target.name} sent an answer that isn't JSON.`);
  return data;
}
