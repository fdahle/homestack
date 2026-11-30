// Copied from kit/server/links.js by kit/sync.mjs. Change it there, not here.
import { createHash, timingSafeEqual } from 'node:crypto';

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

export const APP_IDS = ['backlog', 'checkpoint', 'fernweh', 'notizbuch', 'puls', 'regal', 'stammbaum', 'stammtisch', 'stapel', 'start', 'todo', 'watchlist'];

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
// Without LINK_TOKEN the link routes aren't there (404); a missing or wrong token gets a 401.
// They come before the login, so the token is the only key: make it long (openssl rand -hex 32).

const digest = (s) => createHash('sha256').update(String(s)).digest();
// Same length either way, so the comparison takes the same time whatever was sent
export const sameSecret = (a, b) => timingSafeEqual(digest(a), digest(b));

export const linkTokens = (value = process.env.LINK_TOKEN) => String(value || '').split(/[\s,]+/).filter(Boolean);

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

// GET `path` for other apps: handler(req) → the JSON answer (may be async; throw for a 4xx/5xx)
export function mountLink(app, path, handler, { tokens = linkTokens() } = {}) {
  app.get(path, linkRoute(tokens, handler));
}

// POST `path` for other apps that write here (Start logging a meal in Puls): the same token,
// a small JSON body (req.body, {} without one). handler(req) → the JSON answer, as for GET.
// The app's own checks apply: throw a BadRequest for what it can't take.
export function mountLinkAction(app, path, handler, { tokens = linkTokens() } = {}) {
  app.post(path, linkRoute(tokens, (req) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
    return handler(req);
  }));
}

// Another app to ask: { enabled, name, url, token } from <PREFIX>_URL and <PREFIX>_LINK_TOKEN
export function linkTarget(prefix, name, env = process.env) {
  const url = String(env[`${prefix}_URL`] || '').trim().replace(/\/+$/, '');
  const token = String(env[`${prefix}_LINK_TOKEN`] || '').trim();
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
  if (res.status === 401) throw new Error(`${target.name} rejected the link token: it isn't in its LINK_TOKEN.`);
  if (res.status === 404 && !res.headers.get('content-type')?.includes('json')) throw new Error(`${target.name} answered 404: wrong address?`);
  let data = null;
  try {
    data = await res.json();
  } catch {
    // below
  }
  if (res.status === 404 && data?.error === 'not_found') throw new Error(`${target.name} has no LINK_TOKEN set up (or is too old for this link).`);
  if (!res.ok) {
    const code = typeof data?.error === 'string' ? data.error : null;
    throw Object.assign(new Error(`${target.name} answered with HTTP ${res.status}${code ? ` (${code})` : ''}.`), { status: res.status, code });
  }
  if (data === null) throw new Error(`${target.name} sent an answer that isn't JSON.`);
  return data;
}
