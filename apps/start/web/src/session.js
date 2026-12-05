import { watch } from 'vue';
import { api, ApiError, onLogout, session } from './kit/api.js';

// The kit asks the server who is logged in (GET /api/me) before the first page. Offline that
// fails, and Start would show the login page instead of the last Heute it kept. So the device
// remembers the account it last saw (as in To-do): with it, the page starts at once and checks
// with the server behind the scenes. Only a real "not logged in" from the server ends it.

const KEY = 'start-user';
// Heute's last answers per mode (HomeView.vue): they go with the login
export const SNAPSHOT_PREFIX = 'start.today.';

function remembered() {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

function remember(user) {
  try {
    if (user) localStorage.setItem(KEY, JSON.stringify(user));
    else localStorage.removeItem(KEY);
  } catch {
    // no storage: the page just won't open offline
  }
}

function forgetSnapshots() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(SNAPSHOT_PREFIX)) localStorage.removeItem(key);
  } catch {
    // no storage
  }
}

// Logging out leaves nothing of Heute on the device for the next person
onLogout({ after: forgetSnapshots });

export function restoreSession(router) {
  const user = remembered();
  if (user) {
    session.user = user;
    session.checked = true;
    api('/me').then((fresh) => (session.user = fresh), (err) => {
      if (!(err instanceof ApiError) || ![401, 403].includes(err.status)) return; // offline: carry on
      session.user = null;
      forgetSnapshots();
      router.replace({ name: 'login', query: { next: router.currentRoute.value.fullPath } });
    });
  }
  watch(() => session.user, remember, { deep: true });
}
