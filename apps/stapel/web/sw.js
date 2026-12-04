// Stapel's service worker: in a comic shop without signal the app still opens and shows your
// collection as it was last loaded, to read only (marking needs the server). vite.config.js
// fills in the list of built files and the version when it builds dist/sw.js from this file.
//
// - Pages: from the network when there is one (so a login proxy can step in), else the kept copy.
// - The built files: kept per version; a new build brings a new version and drops the old one.
// - Covers (/covers/…): never change under their name, so once seen they're kept.
// - The pages' data (GET /api/home, /collection, /wishlist, a series, an issue, /me): from the
//   network, and each answer is kept; without a network, or after a few seconds of a bad one,
//   the kept answer. Everything else in /api (changes, search, export) always goes to the network.
// Logging out deletes the kept answers (main.js).

const VERSION = '__VERSION__';
const FILES = __FILES__;
const APP_CACHE = `stapel-app-${VERSION}`;
const COVER_CACHE = 'stapel-covers';
const API_CACHE = 'stapel-api';
const KEPT_API = /^\/api\/(me|home|collection|wishlist|series\/\d+|issues\/\d+)$/;
const SLOW_NETWORK = 5000;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(APP_CACHE);
    await cache.addAll(FILES);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('stapel-app-') && key !== APP_CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

async function page(request) {
  try {
    return await fetch(request);
  } catch {
    return (await caches.match('/index.html', { cacheName: APP_CACHE })) || Response.error();
  }
}

async function kept(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.type === 'basic') cache.put(request, response.clone());
  return response;
}

// Network first. Only a plain 200 is kept: a login redirect or a 401 goes to the page as it is.
async function data(event) {
  const { request } = event;
  const cache = await caches.open(API_CACHE);
  const network = fetch(request).then(async (response) => {
    if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
    return response;
  });
  // Even when the kept answer went out first, the fresh one still lands in the cache
  event.waitUntil(network.catch(() => {}));
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_NETWORK));
  try {
    const first = await Promise.race([network, slow]);
    if (first) return first;
    // A slow network: the kept answer if there is one, else keep waiting
    return (await cache.match(request)) || (await network);
  } catch (err) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    if (KEPT_API.test(url.pathname) && !url.search) event.respondWith(data(event));
    return;
  }
  if (request.mode === 'navigate') return event.respondWith(page(request));
  if (url.pathname.startsWith('/covers/')) return event.respondWith(kept(request, COVER_CACHE));
  if (FILES.includes(url.pathname)) return event.respondWith(kept(request, APP_CACHE));
});
