// Notizbuch's service worker: it keeps the app itself on the device, so it opens without a
// network. The notes are kept by the app (IndexedDB), not here. vite.config.js fills in the
// list of built files and the version when it builds dist/sw.js from this file.
//
// - Pages: from the network when there is one (so a login proxy can step in), else the kept copy.
// - The built files: kept per version; a new build brings a new version and drops the old one.
// - Attached files (/files/…): never change under their id, so once seen they're kept for offline.
// - /api: never touched, always the network.
// - Shared from another app (POST /share, the manifest's share_target): the pictures and files
//   wait in a cache of their own until the page takes them (lib/share.js).

const VERSION = '__VERSION__';
const FILES = __FILES__;
const APP_CACHE = `notizbuch-app-${VERSION}`;
const FILE_CACHE = 'notizbuch-files';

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
      if (key.startsWith('notizbuch-app-') && key !== APP_CACHE) await caches.delete(key);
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

// What another app shared: the files into the share cache (what was there before goes), the
// title, text and link into the address of the page that makes a note of it
const SHARE_CACHE = 'notizbuch-share';
async function shared(request) {
  const query = new URLSearchParams();
  try {
    const form = await request.formData();
    const cache = await caches.open(SHARE_CACHE);
    for (const key of await cache.keys()) await cache.delete(key);
    const files = form.getAll('files').filter((f) => typeof f === 'object' && f.size);
    for (const [i, file] of files.entries()) {
      const headers = { 'Content-Type': file.type || 'application/octet-stream', 'X-Name': encodeURIComponent(file.name || '') };
      await cache.put(`/shared/${i}`, new Response(file, { headers }));
    }
    for (const key of ['title', 'text', 'url']) {
      const value = form.get(key);
      if (typeof value === 'string' && value.trim()) query.set(key, value);
    }
    if (files.length) query.set('files', String(files.length));
  } catch (err) {
    console.warn('Share:', err);
  }
  return Response.redirect(new URL(`/share?${query}`, self.location.origin).href, 303);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share') return event.respondWith(shared(request));
  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') return event.respondWith(page(request));
  if (url.pathname.startsWith('/files/')) return event.respondWith(kept(request, FILE_CACHE));
  if (FILES.includes(url.pathname)) return event.respondWith(kept(request, APP_CACHE));
});
