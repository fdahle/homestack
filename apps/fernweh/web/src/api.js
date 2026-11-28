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
    if (response.type === 'opaqueredirect') {
      proxyLoginExpired()
      throw new Error('Your sign-in has expired. Reload the page to sign in again.')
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
        if (write) throw Object.assign(new Error('Your session has expired. Sign in again in a new tab, then save again.'), { status: 401 })
      }
      throw Object.assign(new Error(data?.error || `Request failed (${response.status})`), { status: response.status, requiresPassword: data?.requiresPassword, meta: data?.meta })
    }
    return response
  }
}

export async function apiJson(url, options) {
  const response = await apiFetch(url, options)
  try { return await response.json() } catch { throw new Error('The server returned an invalid response. Please retry.') }
}

export async function apiList(url, options) {
  const data = await apiJson(url, options)
  if (!Array.isArray(data)) throw new Error('The server returned an invalid list. Please retry.')
  return data
}
