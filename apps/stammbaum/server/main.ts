import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, familyApi, parseAddress, sendFile } from './api';
import { linkApi, linkTokens } from './link';
import { peopleLinks, peopleTarget } from './people';
import { homestackApps, megabytes, missingSecret, proxySecret as proxySecretIn, proxyUsers, switchedOn, withFernweh } from './settings';

/**
 * The app and its family, behind the reverse proxy: the built page from
 * dist/, and family.md read — and written — live from DATA_DIR. Nothing here
 * checks passwords; the proxy in front does, and passes on who logged in.
 *
 *   DATA_DIR                the folder with family.md and photos/  (./data)
 *   PORT, HOST              where to listen                        (3065, 127.0.0.1)
 *   STAMMBAUM_USER_HEADER   the header naming the login            (Remote-User)
 *   AUTH_PROXY_USERS        logins that may use the app at all — the owner;
 *                           relatives get share links (HOMESTACK_AUTH_PROXY_USERS;
 *                           * for everyone logged in, empty for nobody)
 *   STAMMBAUM_EDITORS       logins that may edit, comma-separated  (everyone)
 *   STAMMBAUM_READONLY=1    nobody may edit (also true, yes, on)
 *   STAMMBAUM_MAX_PHOTOS_MB how much photos/ may hold, in MB      (2048)
 *   AUTH_PROXY_SECRET       if set, only requests whose X-Auth-Proxy-Secret
 *                           header carries it are answered        (unset)
 *                           (the old names STAMMBAUM_PROXY_SECRET and
 *                           X-Stammbaum-Proxy still work, for now)
 *                           — and with NODE_ENV=production, as in the
 *                           docker image, the server will not start without it.
 *                           Behind the proxy the family, its photos and api/
 *                           are only for someone logged in (a 401 otherwise);
 *                           the page, its icons and /healthz are for anyone,
 *                           and share/<token>/ for anyone with a link the owner made.
 *   LINK_TOKEN              tokens the other homestack apps (Start, Calendar) ask
 *                           api/link/ with, over the Docker network and not through
 *                           the proxy (link.ts); else HOMESTACK_LINK_SECRET's. Unset: no api/link/
 *   FERNWEH_URL             Fernweh's address, for the map links on places (else HOMESTACK_APPS)
 *   CONTACTS_URL, CONTACTS_LINK_TOKEN, CONTACTS_PUBLIC_URL
 *                           Contacts, for "In Contacts öffnen" (people.ts; else HOMESTACK_APPS
 *                           and HOMESTACK_LINK_SECRET)
 */
const refusal = missingSecret(process.env);
if (refusal) {
  console.error(refusal);
  process.exit(1);
}
const dataDir = path.resolve(process.env.DATA_DIR ?? 'data');
const staticDir = path.resolve(process.env.STATIC_DIR ?? fileURLToPath(new URL('../dist', import.meta.url)));
const port = Number(process.env.PORT ?? 3065);
const host = process.env.HOST ?? '127.0.0.1';
const userHeader = (process.env.STAMMBAUM_USER_HEADER ?? 'remote-user').toLowerCase();
const editors = (process.env.STAMMBAUM_EDITORS ?? '')
  .split(',')
  .map((login) => login.trim().toLowerCase())
  .filter(Boolean);
const users = proxyUsers(process.env);
if (proxySecretIn(process.env) && !users.length) {
  console.error('AUTH_PROXY_SECRET is set but AUTH_PROXY_USERS (or HOMESTACK_AUTH_PROXY_USERS) is empty: nobody will get in, only share links work. Set it to your login, or to * for everyone the proxy lets through.');
}
// Compared as hashes, so the comparison takes as long whatever was sent.
const secretText = proxySecretIn(process.env);
const proxySecret = secretText ? digest(secretText) : undefined;
// A value it cannot read keeps the family safe rather than open.
const readonly = switchedOn(process.env.STAMMBAUM_READONLY);
if (readonly === undefined) console.warn(`STAMMBAUM_READONLY="${process.env.STAMMBAUM_READONLY}" is neither yes nor no — read-only, to be safe`);
const writable = readonly === false;
const DEFAULT_PHOTOS_MB = 2048;
let maxPhotoBytes = megabytes(process.env.STAMMBAUM_MAX_PHOTOS_MB, DEFAULT_PHOTOS_MB);
if (maxPhotoBytes === undefined) {
  console.warn(`STAMMBAUM_MAX_PHOTOS_MB="${process.env.STAMMBAUM_MAX_PHOTOS_MB}" is no number of megabytes — ${DEFAULT_PHOTOS_MB} it is`);
  maxPhotoBytes = DEFAULT_PHOTOS_MB * 1024 * 1024;
}

const api = familyApi({
  dataDir,
  user: (request) => {
    const value = request.headers[userHeader];
    const login = (Array.isArray(value) ? value[0] : value)?.trim();
    return login || undefined;
  },
  editors,
  writable,
  users,
  apps: withFernweh(homestackApps(process.env.HOMESTACK_APPS), process.env.FERNWEH_URL),
  people: peopleLinks(peopleTarget(process.env)),
  // With the secret it stands behind the proxy, which always names who logged in: a request
  // without a name got past the login by mistake (a bypass rule too wide), so no family for it.
  // `npm start` on a laptop has no proxy and no names, and stays open.
  loginRequired: proxySecret !== undefined,
  maxPhotoBytes,
});

/**
 * What the page may load and run: only its own files. Styles may be inline —
 * the flag font arrives as a <style>, and the views set positions on elements —
 * and pictures may be data: and blob: URLs, which saving the tree draws with.
 */
const PAGE_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest();
}

/** Whether the request came through the proxy — always, unless AUTH_PROXY_SECRET says how to tell. */
function fromProxy(request: IncomingMessage): boolean {
  if (!proxySecret) return true;
  // X-Stammbaum-Proxy is the header's old name, until the nginx secret file says the new one.
  const value = request.headers['x-auth-proxy-secret'] ?? request.headers['x-stammbaum-proxy'];
  return typeof value === 'string' && timingSafeEqual(digest(value), proxySecret);
}

async function serveStatic(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.statusCode = 405;
    response.end();
    return;
  }
  const pathname = parseAddress(request.url)?.pathname;
  const wanted = pathname === '/' ? '/index.html' : pathname && decode(pathname);
  if (!wanted) {
    response.statusCode = 400;
    response.end('bad address');
    return;
  }
  const file = path.resolve(staticDir, `.${wanted}`);
  if (!file.startsWith(staticDir + path.sep)) {
    response.statusCode = 404;
    response.end('not found');
    return;
  }
  const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
  await sendFile(request, response, file, {
    'Content-Type': type,
    // Built assets carry a hash in their name; the page itself must be fresh.
    'Cache-Control': wanted.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...(type.startsWith('text/html') ? { 'Content-Security-Policy': PAGE_POLICY } : {}),
  });
}

// Start's and Calendar's questions (link.ts): container to container, with a token instead of the proxy.
const link = linkApi({ dataDir, tokens: linkTokens(process.env) });

// Exported for the tests, to close it again.
export const server = createServer((request, response) => {
  const fail = (error: unknown) => {
    console.error(error);
    if (!response.headersSent) {
      response.statusCode = 500;
      response.end();
    }
  };
  try {
    // For docker's health check: says the server is up, and nothing about the family.
    if (request.url === '/healthz') {
      response.setHeader('Content-Type', 'text/plain; charset=utf-8');
      response.end('ok');
      return;
    }
    response.setHeader('Referrer-Policy', 'same-origin');
    if (link(request, response)) return;
    if (!fromProxy(request)) {
      response.statusCode = 403;
      response.end('not through the proxy');
      return;
    }
    api(request, response, () => serveStatic(request, response).catch(fail));
  } catch (error) {
    fail(error);
  }
}).listen(port, host, () => {
  const who = !writable ? 'nobody (read-only)' : editors.length > 0 ? editors.join(', ') : 'everyone logged in';
  const owners = users.length > 0 ? users.join(', ') : 'everyone logged in';
  const through = proxySecret ? 'only through the proxy' : 'from whatever reaches the port (no AUTH_PROXY_SECRET)';
  console.log(`Stammbaum on http://${host}:${(server.address() as AddressInfo).port} — family from ${dataDir}, for ${owners} and share links, editing: ${who}, answering ${through}`);
});

// Once a day, a minute after starting and then every 24 hours: the photos nothing names any
// more go (unusedPhotos in api.ts). Not while the family is read-only.
if (writable) {
  const tidy = () =>
    api.tidyPhotos().then(
      (gone) => gone.length > 0 && console.log(`Removed photos nothing names: ${gone.join(', ')}`),
      (error) => console.error('Tidying photos/ failed:', error),
    );
  setTimeout(tidy, 60 * 1000).unref();
  setInterval(tidy, 24 * 60 * 60 * 1000).unref();
}

// `docker stop` and Ctrl-C: no new requests, and the saves under way are
// written to the end before the server goes.
let stopping = false;
function stop(signal: string): void {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: stopping once the last save is written`);
  server.close(() => void api.idle().then(() => process.exit(0)));
  // Someone keeping a connection open does not keep the server up for ever.
  setTimeout(() => void api.idle().then(() => process.exit(0)), 8000).unref();
}
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
