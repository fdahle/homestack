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
  try {
    const { people } = await api('/people');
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

// After the login, and whenever the app comes back to the front
watch(() => session.user?.id, (id) => id && loadFriends({ force: true }), { immediate: true });
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && loadFriends());

onLogout({
  after: () => {
    friends.value = null;
    try {
      localStorage.removeItem(KEY);
    } catch {
      // nothing kept
    }
  },
});

// A friend's page in Stammtisch, when it's in HOMESTACK_APPS
export const friendUrl = (id) => {
  const base = appUrl('stammtisch');
  return base ? `${base}/friend/${id}` : null;
};
