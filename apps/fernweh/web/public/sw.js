// Service worker: makes the app installable and opens it quickly.
// - App pages: network first, falling back to the cached app shell (index.html) when offline.
// - Hashed build assets: cache first (their URLs change on every build); assets of older builds
//   are pruned whenever a new index.html arrives.
// - Icons and manifest: stale-while-revalidate, so a changed icon shows up on the next visit.
// - Your places, categories, collections, persons and trip legs (GET /api/markers and the like):
//   network first, the last answer kept for when there is no connection, marked with
//   X-Fernweh-Offline-Copy so the app can say it shows a saved copy. Your own photos (/api/photos/…,
//   a new name for every picture): cache first. Signing out deletes this copy (stores/auth.js), and
//   so does a 401 or 403 from the server. Changes need the connection.
// - Other API calls, map tiles and other sites: never cached here.
const CACHE = 'fernweh-v2'
const DATA = 'fernweh-data' // read by stores/auth.js too
const DATA_PATHS = /^\/api\/(markers|categories|collections|persons|collections\/\d+\/segments)$/
const PHOTO_PATH = /^\/api\/photos\/[\w-]+\.(jpg|png|webp)$/
const STATIC = ['/manifest.webmanifest', '/theme-init.js', '/icon.svg', '/icon-192.png', '/icon-512.png', '/icon-180.png', '/icon-maskable-512.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['/', ...STATIC])).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE && key !== DATA).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

const assetPaths = (html) => new Set([...html.matchAll(/["'(](\/assets\/[^"')\s]+)/g)].map((m) => m[1]))

// Stores a freshly fetched index.html as the offline shell. When it belongs to a new build, drop
// cached assets the new page does not reference (lazy chunks of the new build are re-cached as
// they load), so old builds do not pile up.
async function updateShell(response) {
  const cache = await caches.open(CACHE)
  const html = await response.clone().text()
  const previous = await cache.match('/')
  const changed = !previous || (await previous.text()) !== html
  await cache.put('/', response)
  if (!changed) return
  const keep = assetPaths(html)
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname
    if (path.startsWith('/assets/') && !keep.has(path)) await cache.delete(request)
  }
}

// Network first; without a connection the saved copy, marked as one
async function dataFirst(request) {
  try {
    const response = await fetch(request)
    if (response.ok) {
      const copy = response.clone()
      caches.open(DATA).then((cache) => cache.put(request, copy)).catch(() => {})
    } else if (response.status === 401 || response.status === 403) {
      await caches.delete(DATA)
    }
    return response
  } catch (err) {
    const cached = await (await caches.open(DATA)).match(request)
    if (!cached) throw err
    const headers = new Headers(cached.headers)
    headers.set('X-Fernweh-Offline-Copy', '1')
    return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers })
  }
}

async function photoFirst(request) {
  const cache = await caches.open(DATA)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok) await cache.put(request, response.clone())
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (DATA_PATHS.test(url.pathname)) { event.respondWith(dataFirst(request)); return }
  if (PHOTO_PATH.test(url.pathname)) { event.respondWith(photoFirst(request)); return }
  if (url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          // Only the app's HTML may become the shell: opening /icon-512.png or /sw.js directly
          // is a navigation too.
          const isHtml = (response.headers.get('Content-Type') || '').includes('text/html')
          if (response.ok && isHtml && !response.redirected) {
            try { await updateShell(response.clone()) } catch { /* caching is best effort */ }
          }
          return response
        })
        .catch(async () => (await caches.match('/')) || Response.error()),
    )
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put(request, copy))
        }
        return response
      })),
    )
    return
  }

  if (STATIC.includes(url.pathname)) {
    const refresh = fetch(request).then(async (response) => {
      if (response.ok) await (await caches.open(CACHE)).put(request, response.clone())
      return response
    })
    event.respondWith(caches.match(request).then((cached) => {
      if (cached) { event.waitUntil(refresh.catch(() => {})); return cached }
      return refresh
    }))
  }
})
