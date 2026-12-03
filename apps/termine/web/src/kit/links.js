// Copied from kit/web/links.js by kit/sync.mjs. Change it there, not here.
// The other homestack apps, when the server lists them (HOMESTACK_APPS, see server/links.js):
// for the app switcher, and for handing something over to another app ("Als Aufgabe" in
// Notizbuch). Without the list nothing here shows, so each app still works on its own.
//
// A handoff opens the other app's page with the data after the # in its address:
//   https://tasks.example.org/new#hs=<base64url JSON>
// The part after # never leaves the browser: no server, nginx log or proxy sees the note, and
// no address length limit applies. The other app reads it (readHandoff), makes its item for
// whoever is logged in there, and takes it out of the address. The data:
//   { title, text, items: [{ text, done }], labels: [], people: [{ id, name }], from: { app, url } }
// people: friends from Stammtisch (their id there), for To-do's tasks about someone.
// Each app picks what it can use. A link back to where it came from goes in from.url.

import { computed } from 'vue';
import { session } from './api.js';

export const APPS = {
  backlog: { name: 'Backlog', color: '#4b5d78' },
  checkpoint: { name: 'Checkpoint', color: '#5448c8' },
  fernweh: { name: 'Fernweh', color: '#7b3fa0' },
  notizbuch: { name: 'Notizbuch', color: '#b07c00' },
  puls: { name: 'Puls', color: '#c8322f' },
  regal: { name: 'Regal', color: '#3d7a3a' },
  stammbaum: { name: 'Stammbaum', color: '#7a4e2d' },
  stammtisch: { name: 'Stammtisch', color: '#b2482a' },
  stapel: { name: 'Stapel', color: '#2f5fa8' },
  start: { name: 'Start', color: '#41464f' },
  termine: { name: 'Termine', color: '#1b5e8a' },
  todo: { name: 'To-do', color: '#b02058' },
  watchlist: { name: 'Watchlist', color: '#14787a' },
};

// The other apps (not this one), in the order of the list
export const otherApps = computed(() =>
  (session.user?.apps || [])
    .filter((a) => APPS[a.id] && sameApp(a.url) === false)
    .map((a) => ({ ...a, ...APPS[a.id] })));

function sameApp(url) {
  try {
    return new URL(url).origin === window.location.origin;
  } catch {
    return null;
  }
}

export const appUrl = (id) => otherApps.value.find((a) => a.id === id)?.url ?? null;
export const hasApp = (id) => Boolean(appUrl(id));

// Which app an address belongs to ({ id, name } or null): to name a link "In Notizbuch öffnen"
export function appOf(url) {
  return otherApps.value.find((a) => url === a.url || url.startsWith(`${a.url}/`)) || null;
}

// --- handing over ---

function encode(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decode(text) {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
}

// The address of `path` in app `id` with `data` handed over, or null when that app isn't there
export function handoffUrl(id, path, data) {
  const base = appUrl(id);
  return base ? `${base}${path}#hs=${encode(data)}` : null;
}

// Opens it in a new tab (on a phone: the other app, or a browser tab with it). False when it can't.
export function handOff(id, path, data) {
  const url = handoffUrl(id, path, data);
  if (!url) return false;
  window.open(url, '_blank', 'noopener');
  return true;
}

// What another app handed over in this address's # (route.hash), or null. Only plain values
// come through, cut to sensible lengths; the app checks the rest like anything typed.
export function readHandoff(hash) {
  const m = /^#?hs=([A-Za-z0-9_-]+)$/.exec(hash || '');
  if (!m) return null;
  let raw;
  try {
    raw = decode(m[1]);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const from = raw.from && typeof raw.from === 'object' ? raw.from : {};
  const fromUrl = str(from.url, 2000);
  return {
    title: str(raw.title, 1000).trim(),
    text: str(raw.text, 500_000).trim(),
    items: (Array.isArray(raw.items) ? raw.items : [])
      .filter((i) => i && typeof i.text === 'string' && i.text.trim())
      .slice(0, 500)
      .map((i) => ({ text: i.text.trim().slice(0, 1000), done: Boolean(i.done) })),
    labels: (Array.isArray(raw.labels) ? raw.labels : []).filter((l) => typeof l === 'string' && l.trim()).slice(0, 30).map((l) => l.trim().slice(0, 60)),
    people: (Array.isArray(raw.people) ? raw.people : [])
      .filter((p) => p && Number.isInteger(p.id) && p.id > 0 && typeof p.name === 'string')
      .slice(0, 20)
      .map((p) => ({ id: p.id, name: p.name.trim().slice(0, 200) })),
    from: {
      app: APPS[from.app] ? from.app : null,
      url: /^https?:\/\//.test(fromUrl) ? fromUrl : null,
    },
  };
}
