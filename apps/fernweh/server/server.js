// The settings come from the environment: Docker Compose's, or `npm start` / `npm run dev`, which
// read .env and the homestack.env all homestack apps share (HOMESTACK_APPS), like every app here.
import { fileURLToPath } from 'url'
import { basename, join, dirname } from 'path'

// SESSION_SECRET signed the old login cookies; the kit's sessions keep their key in the database.
if (process.env.SESSION_SECRET) console.warn('SESSION_SECRET is no longer used; it can go from .env.')

import express from 'express'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'

import './db.js' // opens the database and runs migrations before any route loads
import { parseTrustProxy } from './utils/trustProxy.js'

if (process.env.RESET_PASSWORD) {
  console.warn('RESET_PASSWORD is no longer supported. Run "node server/reset-password.js" once instead (see README).')
}

import markerRoutes from './routes/markers.js'
import categoryRoutes from './routes/categories.js'
import collectionRoutes from './routes/collections.js'
import personRoutes from './routes/persons.js'
import shareLinksRoutes from './routes/shareLinks.js'
import publicShareRoutes from './routes/publicShare.js'
import backupRoutes from './routes/backup.js'
import linkRoutes from './routes/links.js'
import stammtischRoutes from './routes/stammtisch.js'
import photoRoutes from './routes/photos.js'
import stammbaumRoutes from './routes/stammbaum.js'
import { prunePhotos } from './utils/photos.js'
import { scheduleStammtischSync } from './utils/stammtisch.js'
import { proxySecret } from './middleware/auth.js'
import { auth, users } from './accounts.js'
import { mountAccount } from './kit/http.js'
import { homestackApps, mountLink } from './kit/links.js'
import { calendarBetween, calendarRange, startSearch, startToday } from './utils/today.js'
import { searchQuery } from './utils/search.js'
import db from './db.js'

// Today in the server's TZ, as the dates on the map are meant
const localDay = () => new Intl.DateTimeFormat('sv-SE', { timeZone: process.env.TZ || undefined }).format(new Date())

const app = express()
const PORT = process.env.PORT || 3063

// Number of reverse proxies in front of the app (default none; docker-compose sets 1 for nginx).
// Only correct when the app port is not reachable directly — docker-compose binds it to 127.0.0.1 for that reason.
app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY))

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc:  ["'self'"],
      styleSrc:   ["'self'", "'unsafe-inline'"],
      // https: covers the other homestack apps' icons on a server; their own addresses too (http locally)
      imgSrc:     ["'self'", "data:", "https:", ...homestackApps().map((a) => new URL(a.url).origin)],
      connectSrc: ["'self'", "https://nominatim.openstreetmap.org", "https://routing.openstreetmap.de", "https://api.openrouteservice.org", "https://overpass-api.de", "https://photon.komoot.io", "https://*.wikipedia.org", "https://commons.wikimedia.org"],
      fontSrc:    ["'self'", "data:"],
      objectSrc:  ["'none'"],
      frameAncestors: ["'self'"],
    },
  },
  // OSM tile and Nominatim usage policies require a referrer; helmet's default sends none.
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  // The other homestack apps (sibling subdomains, one site) show Fernweh's icon in their app
  // switcher; other sites still can't embed anything of Fernweh's.
  crossOriginResourcePolicy: { policy: 'same-site' },
}))

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
// SameSite=Strict still sends the cookie from sibling subdomains (all of *.fdahle.de is one
// "site"), so writes from another origin are refused here. Browsers say where a request comes from
// in Sec-Fetch-Site (older ones only in Origin); requests with neither header (curl, scripts,
// server to server) come with no browser cookie and pass. Public share links take POSTs (the
// link's password) from anyone, so they stay open.
function crossOrigin(req) {
  const site = req.get('sec-fetch-site')
  if (site) return site !== 'same-origin' && site !== 'none'
  const origin = req.get('origin')
  if (!origin) return false
  try { return new URL(origin).host !== req.get('host') } catch { return true } // "null" and other junk
}
app.use('/api', (req, res, next) => WRITE_METHODS.has(req.method) && !req.path.startsWith('/public/share/') && crossOrigin(req)
  ? res.status(403).json({ error: 'Requests from other sites are not allowed.' })
  : next())
// The restore route parses its large body itself, after authentication; everything else gets a small limit.
const smallJson = express.json({ limit: '2mb' })
app.use((req, res, next) => req.path === '/api/backup/restore' ? next() : smallJson(req, res, next))
// Express 5 leaves req.body undefined for requests without a body; the routes expect an object.
app.use((req, _res, next) => { req.body ??= {}; next() })

// Generous for the single owner: a 1000-row import, the background country lookup (~1 write/s)
// and long trip-editing sessions must fit, while a runaway client is still stopped.
const writeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 3000, standardHeaders: true, handler: (_req, res) => res.status(429).json({ error: 'Write limit reached. Please wait before retrying.' }) })
const applyWriteLimiter = (req, res, next) =>
  WRITE_METHODS.has(req.method) ? writeLimiter(req, res, next) : next()

// Sign-in, sign-out and the account, as in every homestack app (design kit, server/accounts.js):
// POST /api/login, POST /api/logout (every device), GET/PATCH /api/me (name, language, password,
// and the other homestack apps). The kit limits wrong guesses per address, per name and in total.
// The routers below check the login themselves (middleware/auth.js); share links stay public.
// Start's "Heute": trips coming up and places planned (utils/today.js), server to server with
// the link token (LINK_TOKEN or HOMESTACK_LINK_SECRET); nginx answers /api/link/ from outside with a 404
mountLink(app, '/api/link/today', () => startToday(db, localDay()), { id: 'fernweh' })
// Termine's calendar: trips and planned places between two days (utils/today.js)
mountLink(app, '/api/link/calendar', (req) => {
  const range = calendarRange(req.query)
  if (!range) throw Object.assign(new Error('bad_range'), { status: 400 })
  return calendarBetween(db, range.from, range.to)
}, { id: 'fernweh' })
// Start's search: places and collections that have the words (utils/today.js)
mountLink(app, '/api/link/search', (req) => {
  const q = searchQuery(req.query.q)
  if (!q) throw Object.assign(new Error('bad_query'), { status: 400 })
  return startSearch(db, q)
}, { id: 'fernweh' })
mountAccount(app, { auth, users, protect: ['/api/me'] })
app.use('/api/markers', applyWriteLimiter, markerRoutes)
app.use('/api/categories', applyWriteLimiter, categoryRoutes)
app.use('/api/collections', applyWriteLimiter, collectionRoutes)
app.use('/api/persons', applyWriteLimiter, personRoutes)
app.use('/api/share-links', applyWriteLimiter, shareLinksRoutes)
app.use('/api/public/share', publicShareRoutes)
app.use('/api/backup', applyWriteLimiter, backupRoutes)
app.use('/api/links', linkRoutes)
app.use('/api/stammtisch', applyWriteLimiter, stammtischRoutes)
app.use('/api/photos', applyWriteLimiter, photoRoutes)
app.use('/api/stammbaum', stammbaumRoutes)

app.get('/api/health', (_req, res) => res.json({ ok: true }))
// The same as every homestack app has, for Docker's health check
app.get('/healthz', (_req, res) => res.type('text').send('ok'))

const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found' }))
// Hashed build assets never change; a missing one (old tab after a redeploy) must 404, not get index.html.
app.use('/assets', express.static(join(DIST, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }))
// The service worker is checked on every visit, so a new one is picked up at once.
app.use(express.static(DIST, {
  index: false,
  setHeaders: (res, path) => { if (basename(path) === 'sw.js') res.setHeader('Cache-Control', 'no-cache') },
}))
app.get('/{*path}', (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(join(DIST, 'index.html')))

app.use((err, _req, res, _next) => {
  if (process.env.NODE_ENV === 'production') console.error(err.message)
  else console.error(err)
  const status = err.status >= 400 && err.status < 500 ? err.status : 500
  res.status(status).json({ error: status === 500 ? 'Internal server error' : err.message })
})

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason)
})

await auth.ensureAdmin()
export const server = app.listen(PORT, () => {
  console.log(`Fernweh API running on http://localhost:${server.address().port}${proxySecret() ? ' (sign-in through the server’s login)' : ''}`)
})
scheduleStammtischSync()
// Photos no place names any more go, a minute after the start and then once a day (utils/photos.js)
const prune = () => { try { prunePhotos(db) } catch (err) { console.error('Removing unused photos failed:', err.message) } }
setTimeout(prune, 60_000).unref()
setInterval(prune, 86_400_000).unref()
