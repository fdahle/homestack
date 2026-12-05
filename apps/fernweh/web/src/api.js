import { ref } from 'vue'
import { t } from './i18n.js'

// True while the places shown are the copy the service worker kept for when there is no
// connection (web/public/sw.js marks such answers); App.vue says so.
export const offlineCopy = ref(false)

// The server answers in English (its logs and tests read the same texts). The ones a person can
// meet are shown in the app's language here; any other text passes through unchanged.
const SERVER_MESSAGES = {
  'Not found': 'errors.not_found',
  'API route not found': 'errors.not_found',
  not_found: 'errors.not_found',
  'Name required': 'errors.nameRequired',
  'First name required': 'errors.firstNameRequired',
  'Invalid color': 'errors.invalidColor',
  'Color must be a six-digit hex color': 'errors.invalidColor',
  'Invalid name or color': 'errors.invalidNameOrColor',
  'Not a trip': 'errors.notATrip',
  'Address marker not found': 'errors.addressMarkerNotFound',
  'Marker not found': 'errors.markerNotFound',
  'Collection not found': 'errors.collectionNotFound',
  'Not in trash': 'errors.notInTrash',
  'Not a valid link': 'errors.notALink',
  'Not a Google Maps link': 'errors.notAGoogleLink',
  'Google didn’t answer — try again shortly.': 'errors.googleNoAnswer',
  'This Google Maps link doesn’t exist (anymore).': 'errors.googleLinkGone',
  'Too many requests. Please wait a few minutes.': 'errors.tooManyRequests',
  'Write limit reached. Please wait before retrying.': 'errors.writeLimit',
  'Requests from other sites are not allowed.': 'errors.crossSite',
  cross_site: 'errors.crossSite',
  'Internal server error': 'errors.serverError',
  server_error: 'errors.serverError',
  bad_request: 'errors.generic',
  not_logged_in: 'errors.notLoggedIn',
  'Share link not found': 'errors.shareNotFound',
  'This share link has expired': 'errors.shareExpired',
  'Too many incorrect passwords. Try again in 15 minutes.': 'errors.tooManyPasswords',
  'Incorrect password': 'errors.wrongSharePassword',
  'filter is required': 'errors.filterRequired',
  'Password must be text and at most 72 bytes': 'errors.sharePasswordLong',
  'Expiry must be a date, or a date and time with a time zone': 'errors.badExpiry',
  'The Contacts import is not set up': 'errors.stammtischOff',
  'Restore failed': 'errors.restoreFailed',
  'Unsupported backup file': 'errors.badBackup',
  'Could not save this marker': 'errors.markerNotSaved',
  'Latitude/longitude are out of range': 'errors.badCoords',
  'Rating must be between 1 and 5': 'errors.badRating',
  'Enter a valid year, month or calendar date': 'errors.badDate',
  'Start date must be before end date': 'errors.startAfterEnd',
  'Waypoints must contain valid coordinates (maximum 100)': 'errors.badViaPoints',
  'Reorder duplicate stops before enabling trip mode': 'errors.duplicateStops',
}
// Texts with a value in them: [pattern, key, the values for t()]
const SERVER_PATTERNS = [
  [/^Password must be at least (\d+) characters$/, 'errors.sharePasswordShort', (m) => ({ n: m[1] })],
  [/^Stop #(\d+) is already used in this trip$/, 'errors.stopTaken', (m) => ({ n: m[1] })],
  [/^\w+ must be a valid date$/, 'errors.badDate'],
  [/^\w+ must be an HTTP\(S\) URL$/, 'errors.badUrl'],
]
export function serverMessage(text) {
  if (typeof text !== 'string') return text
  if (Object.hasOwn(SERVER_MESSAGES, text)) return t(SERVER_MESSAGES[text])
  for (const [pattern, key, vars] of SERVER_PATTERNS) {
    const match = pattern.exec(text)
    if (match) return t(key, vars?.(match))
  }
  return text
}

let onUnauthorized = () => {}
export function setUnauthorizedHandler(handler) { onUnauthorized = handler }

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(new DOMException('Cancelled', 'AbortError')) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, ms)
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
}

// Behind the server's login (Authelia), an expired login doesn't answer the API with a 401:
// nginx redirects the request to the login portal, which fetch can't follow (another origin).
// The API itself never redirects, so a redirect means exactly that, and reloading the page lets
// nginx send the whole page to the portal, which comes back here after the login. At most once
// a minute, so a broken setup can't reload forever. (Like the homestack kit's kit/api.js.)
function proxyLoginExpired() {
  try {
    const last = Number(sessionStorage.getItem('proxyLoginReload') || 0)
    if (Date.now() - last < 60_000) return
    sessionStorage.setItem('proxyLoginReload', String(Date.now()))
  } catch { /* no sessionStorage: reload anyway */ }
  window.location.reload()
}

export async function apiFetch(url, { retryRateLimit = false, onRetry, ...options } = {}) {
  for (;;) {
    const response = await fetch(url, { redirect: 'manual', ...options })
    if (response.headers?.get?.('X-Fernweh-Offline-Copy')) offlineCopy.value = true
    else if (response.ok && /^\/api\/(markers|collections)$/.test(url)) offlineCopy.value = false
    if (response.type === 'opaqueredirect') {
      proxyLoginExpired()
      throw new Error(t('errors.proxyExpired'))
    }
    if (response.status === 429 && retryRateLimit) {
      const header = response.headers.get('Retry-After')
      const delay = Math.max(1000, (Number(header) || 0) * 1000 || Date.parse(header) - Date.now() || 60000)
      onRetry?.(Math.ceil(delay / 1000))
      await wait(delay, options.signal)
      continue
    }
    if (!response.ok) {
      let data
      try { data = await response.json() } catch { /* proxies can return HTML */ }
      if (response.status === 401 && !['/api/login', '/api/logout', '/api/me'].includes(url) && !url.startsWith('/api/public/')) {
        // A rejected write usually comes from an open form: navigating to /login would throw the
        // user's input away, so the caller shows this error and the form stays open.
        const write = !['GET', 'HEAD'].includes((options.method || 'GET').toUpperCase())
        onUnauthorized({ write })
        if (write) throw Object.assign(new Error(t('errors.sessionExpired')), { status: 401 })
      }
      throw Object.assign(new Error(serverMessage(data?.error) || t('errors.requestFailed', { status: response.status })), { status: response.status, code: data?.error, requiresPassword: data?.requiresPassword, meta: data?.meta })
    }
    return response
  }
}

export async function apiJson(url, options) {
  const response = await apiFetch(url, options)
  try { return await response.json() } catch { throw new Error(t('errors.badResponse')) }
}

export async function apiList(url, options) {
  const data = await apiJson(url, options)
  if (!Array.isArray(data)) throw new Error(t('errors.badList'))
  return data
}
