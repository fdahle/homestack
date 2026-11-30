// Your friends from Stammtisch, for "@Anna" and the names on a task. The server asks Stammtisch
// (STAMMTISCH_URL, server.js); the device keeps the last list, so it works offline too.
// friends: [{ id, name, nickname, archived }], or null when Stammtisch isn't linked.

import { computed, ref, watch } from 'vue';
import { api, onLogout, session } from '../api.js';
import { appUrl } from '../kit/links.js';
import { handles as makeHandles } from '../lib/people.js';

const KEY = 'todo-people';

function remembered() {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export const friends = ref(remembered());
export const friendList = computed(() => friends.value || []);
export const handles = computed(() => makeHandles(friendList.value));

let asked = 0;
export async function loadFriends({ force = false } = {}) {
  if (!session.user || (!force && Date.now() - asked < 5 * 60_000)) return;
  asked = Date.now();
  const me = session.user.id;
  try {
    const { people } = await api('/people');
    if (session.user?.id !== me) return; // logged out or someone else meanwhile
    friends.value = people;
    try {
      if (people) localStorage.setItem(KEY, JSON.stringify(people));
      else localStorage.removeItem(KEY);
    } catch {
      // no storage: only for this visit
    }
  } catch {
    // offline, or Stammtisch can't be reached: keep the last list
  }
}

function forgetFriends() {
  friends.value = null;
  asked = 0;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing kept
  }
}

// After the login, and whenever the app comes back to the front. The list leaves the device
// when the login ends (here, elsewhere: a 401) or another account takes over.
watch(() => session.user?.id, (id, old) => {
  if (old && id !== old) forgetFriends();
  if (id) loadFriends({ force: true });
}, { immediate: true });
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && loadFriends());

onLogout({ after: forgetFriends });

// A friend's page in Stammtisch, when it's in HOMESTACK_APPS
export const friendUrl = (id) => {
  const base = appUrl('stammtisch');
  return base ? `${base}/friend/${id}` : null;
};
