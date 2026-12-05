// Contacts from Contacts, for "played with" and "recommended by" on a game. The server asks Contacts
// (CONTACTS_URL, server.js); the device keeps the last list, so the names are there straight away.
// people: [{ id, name, nickname, archived }], or null when Contacts isn't linked: then the fields
// don't show (a game that has names from before still shows them).

import { computed, ref, watch } from 'vue';
import { api, onLogout, session } from './api.js';
import { appUrl } from './kit/links.js';

const KEY = 'checkpoint-people';

function remembered() {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export const people = ref(remembered());
export const peopleLinked = computed(() => Array.isArray(people.value));
// The ones to pick from: not archived, by name
export const pickable = computed(() => (people.value || []).filter((p) => !p.archived).sort((a, b) => a.name.localeCompare(b.name)));

let asked = 0;
export async function loadPeople({ force = false } = {}) {
  if (!session.user || (!force && Date.now() - asked < 5 * 60_000)) return;
  asked = Date.now();
  const me = session.user.id;
  try {
    const { people: list } = await api('/people');
    if (session.user?.id !== me) return; // logged out or someone else meanwhile
    people.value = list;
    try {
      if (list) localStorage.setItem(KEY, JSON.stringify(list));
      else localStorage.removeItem(KEY);
    } catch {
      // no storage: only for this visit
    }
  } catch {
    // offline, or Contacts can't be reached: keep the last list
  }
}

function forgetPeople() {
  people.value = null;
  asked = 0;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing kept
  }
}

// After the login, and whenever the app comes back to the front. The list leaves the device
// when the login ends or another account takes over.
watch(() => session.user?.id, (id, old) => {
  if (old && id !== old) forgetPeople();
  if (id) loadPeople({ force: true });
}, { immediate: true });
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && loadPeople());

onLogout({ after: forgetPeople });

// Someone's page in Contacts, when it's in HOMESTACK_APPS
export const personUrl = (id) => {
  const base = appUrl('contacts');
  return base ? `${base}/friend/${id}` : null;
};
