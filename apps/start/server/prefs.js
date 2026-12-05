// What you set up on Start, the same on every device (in start.db, the kit's settings table):
//
//   layouts: { private: { apps, cards }, work: { apps, cards } }
//     each { order: [ids], hidden: [ids] }: the app tiles (HOMESTACK_APPS) and the cards under
//     Heute (SOURCES), per mode. What `order` doesn't name comes after it, in the usual order,
//     so a new app shows up at the end.
//   areas: { private: '', work: 'Arbeit' }
//     the area To-do and Notizbuch show in each mode (their own "Zuhause"/"Arbeit"); '' for all
//   schedule: { on, days: [1..7], from: 'HH:MM', to: 'HH:MM' }
//     when work mode is on by itself (Monday is 1), on devices set to follow it
//   morning: { on, time: 'HH:MM', days: [1..7] }
//     the morning summary as a push to your devices (morning.js)
//
// Which mode a device is in is the device's own (web/src/modes.js): it follows the schedule,
// or is always one of the two, and the switch on the page overrides it until the day ends.

import { BadRequest } from './kit/errors.js';
import { broken, checkBackup } from './kit/backup.js';
import { APP_IDS } from './kit/links.js';
import { SOURCES } from './today.js';

export const MODES = ['private', 'work'];
const CARD_IDS = SOURCES.map((s) => s.id);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const KEY = 'start_prefs';

// Films, games, books, comics and blogs aren't for work; the rest stays
export const DEFAULT_PREFS = {
  layouts: {
    private: { apps: { order: [], hidden: [] }, cards: { order: [], hidden: [] } },
    work: {
      apps: { order: [], hidden: ['watchlist', 'checkpoint', 'regal', 'stapel', 'backlog', 'stammbaum'] },
      cards: { order: [], hidden: ['watchlist', 'checkpoint', 'regal', 'stapel', 'backlog'] },
    },
  },
  areas: { private: '', work: 'Arbeit' },
  schedule: { on: false, days: [1, 2, 3, 4, 5], from: '08:00', to: '17:00' },
  morning: { on: false, time: '07:30', days: [1, 2, 3, 4, 5] },
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// [ids] from `allowed`, each once; anything else is refused (lenient: left out, for what was
// saved before an app id went away, or under an app's older name)
// Apps that were renamed: their old id → the new one
const RENAMED = { stammtisch: 'contacts', people: 'contacts', termine: 'calendar' };

function ids(value, allowed, lenient) {
  if (!Array.isArray(value)) throw new BadRequest('bad_layout');
  const mapped = lenient ? value.map((id) => RENAMED[id] ?? id) : value;
  const known = mapped.filter((id) => allowed.includes(id));
  if (!lenient && (known.length < value.length || value.length > allowed.length)) throw new BadRequest('bad_layout');
  return [...new Set(known)];
}

function part(value, allowed, fallback, lenient) {
  if (value === undefined) return structuredClone(fallback);
  if (!isObject(value)) throw new BadRequest('bad_layout');
  return { order: ids(value.order ?? [], allowed, lenient), hidden: ids(value.hidden ?? [], allowed, lenient) };
}

// Checks what the page sends (all of it, or some parts: the rest stays as it was) → the prefs
export function cleanPrefs(input, current = DEFAULT_PREFS, { lenient = false } = {}) {
  if (!isObject(input)) throw new BadRequest('bad_prefs');
  const out = structuredClone(current);
  if (input.layouts !== undefined) {
    if (!isObject(input.layouts)) throw new BadRequest('bad_layout');
    for (const mode of MODES) {
      const given = input.layouts[mode];
      if (given === undefined) continue;
      if (!isObject(given)) throw new BadRequest('bad_layout');
      out.layouts[mode] = { apps: part(given.apps, APP_IDS, current.layouts[mode].apps, lenient), cards: part(given.cards, CARD_IDS, current.layouts[mode].cards, lenient) };
    }
  }
  if (input.areas !== undefined) {
    if (!isObject(input.areas)) throw new BadRequest('bad_area');
    for (const mode of MODES) {
      const given = input.areas[mode];
      if (given === undefined) continue;
      if (typeof given !== 'string' || given.trim().length > 40) throw new BadRequest('bad_area');
      out.areas[mode] = given.trim();
    }
  }
  if (input.schedule !== undefined) {
    const s = input.schedule;
    if (!isObject(s)) throw new BadRequest('bad_schedule');
    const next = { ...out.schedule };
    if ('on' in s) next.on = Boolean(s.on);
    if ('days' in s) {
      if (!Array.isArray(s.days) || !s.days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) throw new BadRequest('bad_schedule');
      next.days = [...new Set(s.days)].sort();
    }
    for (const key of ['from', 'to']) {
      if (!(key in s)) continue;
      if (!TIME.test(String(s[key]))) throw new BadRequest('bad_schedule');
      next[key] = s[key];
    }
    if (next.from >= next.to) throw new BadRequest('bad_schedule_times');
    out.schedule = next;
  }
  if (input.morning !== undefined) {
    const m = input.morning;
    if (!isObject(m)) throw new BadRequest('bad_morning');
    const next = { ...out.morning };
    if ('on' in m) next.on = Boolean(m.on);
    if ('days' in m) {
      if (!Array.isArray(m.days) || !m.days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) throw new BadRequest('bad_morning');
      next.days = [...new Set(m.days)].sort();
    }
    if ('time' in m) {
      if (!TIME.test(String(m.time))) throw new BadRequest('bad_morning');
      next.time = m.time;
    }
    out.morning = next;
  }
  return out;
}

export function createPrefs(users) {
  function load() {
    const saved = users.getSetting(KEY);
    if (!saved) return structuredClone(DEFAULT_PREFS);
    try {
      return cleanPrefs(JSON.parse(saved), DEFAULT_PREFS, { lenient: true });
    } catch {
      // Saved by an older Start, or an app it knew is gone: what can't be read starts over
      return structuredClone(DEFAULT_PREFS);
    }
  }
  function save(input) {
    const prefs = cleanPrefs(input, load());
    users.setSetting(KEY, JSON.stringify(prefs));
    return prefs;
  }
  function exportBackup() {
    return { app: 'start', exportedAt: new Date().toISOString(), prefs: load() };
  }
  function restore(data) {
    checkBackup(data, 'start');
    if (!isObject(data.prefs)) throw broken('prefs: not an object');
    let next;
    try {
      next = cleanPrefs(data.prefs, DEFAULT_PREFS, { lenient: true });
    } catch (err) {
      if (err instanceof BadRequest) throw broken(`prefs: ${err.code}`);
      throw err;
    }
    users.setSetting(KEY, JSON.stringify(next));
    return { prefs: next };
  }
  return { load, save, export: exportBackup, restore };
}
