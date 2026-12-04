import { apiFetch } from '../api.js'
import { defineStore } from 'pinia'
import { session } from '../kit/api.js'
import { t } from '../i18n.js'

// Sign-in the homestack way (the design kit's routes, api/accounts.js): POST /api/login with a
// user name and password, POST /api/logout (every device), GET/PATCH /api/me. Behind the homestack
// login (Authelia) there is no password here: /api/me answers for whoever nginx passes on, or 403.
// The kit's components (the app switcher) read who is signed in from the kit's session: kept in step.

// The kit answers with codes; these are what the person reads
const MESSAGES = {
  wrong_login: 'login.wrong',
  too_many_attempts: 'login.tooMany',
  wrong_password: 'errors.wrong_password',
  password_too_short: 'errors.password_too_short',
  password_too_long: 'errors.password_too_long',
  login_via_proxy: 'errors.login_via_proxy',
  not_logged_in: 'errors.notLoggedIn',
}
export function authMessage(err) {
  const key = MESSAGES[err?.code] ?? MESSAGES[err?.message]
  return key ? t(key) : err?.message || t('errors.generic')
}

async function send(url, method, body) {
  try {
    const res = await apiFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
    return await res.json().catch(() => ({}))
  } catch (err) {
    throw Object.assign(new Error(authMessage(err)), { status: err.status })
  }
}

export const useAuthStore = defineStore('auth', {
  state: () => ({
    isAuthenticated: false,
    proxyLogin: false, // AUTH_PROXY_SECRET: the server's login (Authelia) signs in, not a password here
    viaProxy: false,
    user: null, // the kit's /api/me: username, display_name, lang, via_proxy, apps
    _sessionChecked: false,
    sessionExpired: false, // a write was rejected with 401 while the app was open
    offline: false, // the last session check could not reach the server
  }),

  actions: {
    // Whether there is a password to enter here, or the server's login decides. Throws when the
    // server can't be reached.
    async fetchConfig() {
      try {
        await this._me()
        this.proxyLogin = this.viaProxy
      } catch (err) {
        if (err.status === 401) this.proxyLogin = false
        else if (err.status === 403) this.proxyLogin = true
        else throw err
      }
    },

    async _me() {
      const me = await (await apiFetch('/api/me')).json()
      Object.assign(this, { user: me, isAuthenticated: true, viaProxy: Boolean(me?.via_proxy), _sessionChecked: true, sessionExpired: false, offline: false })
      session.user = me
      session.checked = true
      return me
    },

    async checkSession() {
      if (this._sessionChecked && this.isAuthenticated) return true
      try {
        await this._me()
        return true
      } catch (err) {
        // Only the server answering 401 means signed out. A dropped connection or a proxy error
        // must not send the user to a login page that cannot work either; the view's own
        // requests show what failed, and a real 401 there still redirects.
        if (err.status === 401) {
          globalThis.caches?.delete('fernweh-data').catch(() => {})
          this.isAuthenticated = false
          this.offline = false
          return false
        }
        this.offline = !err.status
        return true
      }
    },

    // Called when the tab becomes visible or the connection returns: clears the
    // "session expired" / "offline" hints once the server accepts the session again.
    async recheck() {
      if (!this.sessionExpired && !this.offline) return
      this._sessionChecked = false
      await this.checkSession()
    },

    async login(username, password) {
      await send('/api/login', 'POST', { username, password })
      await this._me()
    },

    // The kit's sign-out ends the sessions on every device
    async logout() {
      await send('/api/logout', 'POST')
      // The copy of your places kept for offline use (web/public/sw.js) goes too
      await globalThis.caches?.delete('fernweh-data').catch(() => {})
      this.isAuthenticated = false
      this._sessionChecked = false
      this.user = null
      session.user = null
    },

    async changePassword(currentPassword, newPassword) {
      this.user = await send('/api/me', 'PATCH', { currentPassword, newPassword })
      session.user = this.user
    },

    invalidateSession() {
      this._sessionChecked = false
    },
  },
})
