import { setUnauthorizedHandler } from './api.js'
import { useAuthStore } from './stores/auth.js'
import { createApp, watch } from 'vue'
import { createPinia } from 'pinia'
import { loadSettings, saveSettings } from './utils/settings.js'
import router from './router/index.js'
import App from './App.vue'
import { applyTheme } from './kit/theme.js'
import { browserLang, lang } from './i18n.js'
import { session } from './kit/api.js'
import './kit/tokens.css'
import './theme.css'

// Light, dark or following the system, kept the kit's way (kit/theme.js, applied when it loads;
// index.html sets it before the first paint). Fernweh used to keep it in its own settings: moved once.
try {
  const old = loadSettings()?.theme
  if (old) {
    if (!localStorage.getItem('theme')) applyTheme(old)
    saveSettings({ theme: undefined })
  }
} catch {}

// German or English: the account's language once signed in, the browser's before (and on a shared map)
watch(() => session.user?.lang, (value) => {
  lang.value = value || browserLang()
  document.documentElement.lang = lang.value
}, { immediate: true })

const app = createApp(App)
app.use(createPinia())
// Logging out on the kit's account page (Settings → Account) empties the kit's session: the auth
// store follows, so the map asks for the login again
watch(() => session.user, (user, before) => {
  if (before && !user) Object.assign(useAuthStore(), { isAuthenticated: false, _sessionChecked: false, user: null })
})
setUnauthorizedHandler(({ write } = {}) => {
  const auth = useAuthStore()
  auth.invalidateSession()
  // Writes keep the page (and any open form); App.vue shows a sign-in link instead.
  if (write) { auth.sessionExpired = true; return }
  auth.isAuthenticated = false
  if (router.currentRoute.value.meta.requiresAuth) router.replace('/login')
})

// After a deploy, an open tab still references the previous build's hashed chunks, which the
// server no longer has. Reload once to pick up the new index.html; the timestamp guards against
// a reload loop when the chunk is missing for another reason.
const CHUNK_RELOAD_KEY = 'mapper_chunk_reload'
function reloadForNewBuild(path) {
  let last = 0
  try { last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0 } catch {}
  if (Date.now() - last < 60000) return false
  try { sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now())) } catch {}
  if (path) window.location.assign(path)
  else window.location.reload()
  return true
}
const CHUNK_ERROR = /dynamically imported module|Importing a module script failed|Unable to preload CSS|error loading dynamically imported/i
window.addEventListener('vite:preloadError', (event) => { if (reloadForNewBuild()) event.preventDefault() })
router.onError((err, to) => {
  if (CHUNK_ERROR.test(err?.message ?? '')) reloadForNewBuild(to?.fullPath)
})

app.use(router)
app.mount('#app')

// Installable app + fast start; skipped in development so Vite's live reload stays untouched.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
}
