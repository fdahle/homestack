// What the calendar page shows: the view (list, week, month), the mode (all, private, work),
// the day it's around, and the events of those days from the server (GET /api/events).
// View and mode stay on this device.

import { computed, reactive, ref, watch } from 'vue';
import { api } from './kit/api.js';
import { rememberedRef } from './kit/util.js';
import { APPS, otherApps } from './kit/links.js';
import { lang, t } from './i18n.js';
import { addDays, AGENDA_DAYS, iso, MAX_AGENDA_DAYS, toDate, viewRange } from './lib/calendar.js';

const wide = typeof window !== 'undefined' && window.matchMedia?.('(min-width: 1024px)').matches;
export const view = rememberedRef('calendar.view', wide ? 'week' : 'agenda', { allowed: ['agenda', 'week', 'month'] });
export const mode = rememberedRef('calendar.mode', 'all', { allowed: ['all', 'private', 'work'] });

export const today = ref(iso(new Date()));
setInterval(() => (today.value = iso(new Date())), 60_000);
export const anchor = ref(today.value);
// The list grows by 30 days at a time ("Weitere 30 Tage"), up to a full year
export const agendaDays = ref(AGENDA_DAYS);
export function moreAgendaDays() {
  agendaDays.value = Math.min(MAX_AGENDA_DAYS, agendaDays.value + AGENDA_DAYS);
}

export const range = computed(() => {
  const r = viewRange(view.value, anchor.value);
  if (view.value !== 'agenda' || agendaDays.value === AGENDA_DAYS) return r;
  const count = Math.min(MAX_AGENDA_DAYS, agendaDays.value);
  const to = addDays(anchor.value, count - 1);
  return { ...r, to, days: Array.from({ length: count }, (_, i) => addDays(anchor.value, i)) };
});

// notes: whether meeting notes can be made (Notizbuch is linked)
export const state = reactive({ events: [], sources: [], notes: false, loading: false, failed: false, loadedKey: '' });
export const refreshing = ref(false);

let asked = 0;
export async function load() {
  const { from, to } = range.value;
  const key = `${from}|${to}|${mode.value}`;
  const mine = ++asked;
  state.loading = true;
  try {
    const answer = await api(`/events?from=${from}&to=${to}&mode=${mode.value}`);
    if (mine !== asked) return;
    Object.assign(state, { events: answer.events, sources: answer.sources, notes: Boolean(answer.notes), failed: false, loadedKey: key });
  } catch {
    if (mine === asked) state.failed = true;
  } finally {
    if (mine === asked) state.loading = false;
  }
}
watch([range, mode], () => load());

// Trigger a server-side feed refresh and reload the current calendar range
export async function refreshNow() {
  if (refreshing.value) return false;
  refreshing.value = true;
  try {
    await api('/feeds/refresh', { method: 'POST' });
    await load();
    return true;
  } finally {
    refreshing.value = false;
  }
}

// --- quick source/calendar visibility toggles (kept on this device) ---

const HIDDEN_KEY = 'calendar.hidden';
function readHidden() {
  try {
    const raw = JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((v) => typeof v === 'string') : [];
  } catch {
    return [];
  }
}
export const hiddenSources = ref(readHidden());
watch(hiddenSources, (list) => {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(list));
  } catch {
    // storage unavailable
  }
});

export const sourceKey = (s) => (s.type === 'own' ? 'own' : `${s.type}:${s.id}`);
export const eventSourceKey = (e) => (e.source.type === 'own' ? 'own' : `${e.source.type}:${e.source.id}`);
export const isSourceHidden = (key) => hiddenSources.value.includes(key);
export function toggleSource(key) {
  hiddenSources.value = hiddenSources.value.includes(key)
    ? hiddenSources.value.filter((k) => k !== key)
    : [...hiddenSources.value, key];
}
export function unhideSource(key) {
  if (hiddenSources.value.includes(key)) hiddenSources.value = hiddenSources.value.filter((k) => k !== key);
}
export function showAllSources() {
  hiddenSources.value = [];
}

export const activeSources = computed(() => state.sources.filter((s) => s.on));
export const hiddenCount = computed(() => activeSources.value.filter((s) => hiddenSources.value.includes(sourceKey(s))).length);
export const visibleEvents = computed(() => {
  if (!hiddenSources.value.length) return state.events;
  const hidden = new Set(hiddenSources.value);
  return state.events.filter((e) => !hidden.has(eventSourceKey(e)));
});

// --- the sources: a feed's colour, an app's colour and address ---

export const FEED_COLORS = ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'gray'];
export function sourceOf(e) {
  // Your own appointments share one entry (their colour)
  if (e.source.type === 'own') return state.sources.find((s) => s.type === 'own') || null;
  return state.sources.find((s) => s.type === e.source.type && s.id === e.source.id) || null;
}
export function sourceColor(s) {
  if (!s) return 'var(--cal-blue)';
  if (s.type === 'app') return APPS[s.id]?.color || 'var(--muted)';
  return `var(--cal-${FEED_COLORS.includes(s.color) ? s.color : 'blue'})`;
}
export const sourceLabel = (s) => (s.type === 'own' ? t('own.name') : s.type === 'app' ? APPS[s.id]?.name || s.name || s.id : s.name || '');
// A CSS colour for the event: the feed's (a variable in style.css) or the app's own
export function colorOf(e) {
  if (e.source.type === 'app') return APPS[e.source.id]?.color || 'var(--muted)';
  const c = sourceOf(e)?.color;
  return `var(--cal-${FEED_COLORS.includes(c) ? c : 'blue'})`;
}
export const appUrl = (id) => otherApps.value.find((a) => a.id === id)?.url ?? null;
// Where an app's entry opens: the app's address and its path
export const hrefOf = (e) => (e.source.type === 'app' && e.path && appUrl(e.source.id) ? `${appUrl(e.source.id)}${e.path}` : null);
export const sourceName = (e) => (e.source.type === 'app' ? APPS[e.source.id]?.name || e.source.id : e.source.type === 'own' ? t('own.name') : sourceOf(e)?.name || '');

// --- words for days and times ---

const fmt = (opts) => new Intl.DateTimeFormat(lang.value, opts);
export const dayHeading = (day) => {
  const long = fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(toDate(day));
  const diff = Math.round((toDate(day) - toDate(today.value)) / 86_400_000);
  const word = Math.abs(diff) <= 1 ? new Intl.RelativeTimeFormat(lang.value, { numeric: 'auto' }).format(diff, 'day') : '';
  const near = word && word.charAt(0).toUpperCase() + word.slice(1);
  return near ? `${near} · ${long}` : long;
};
export const weekdayShort = (day) => fmt({ weekday: 'short' }).format(toDate(day));
export const monthTitle = (day) => fmt({ month: 'long', year: 'numeric' }).format(toDate(day));
export const shortDay = (day) => fmt({ day: 'numeric', month: 'short' }).format(toDate(day));

// "09:30–10:00", "ganztägig", "bis 12. Dez." for one ending on another day
export function timeRange(e, day = e.start.slice(0, 10)) {
  if (e.all_day) {
    if (e.start === e.end) return t('cal.allDay');
    return `${shortDay(e.start)} – ${shortDay(e.end)}`;
  }
  const s = e.start.slice(0, 10) === day ? e.start.slice(11, 16) : '';
  const endsToday = e.end.slice(0, 10) === day;
  const end = endsToday ? e.end.slice(11, 16) : shortDay(e.end.slice(0, 10));
  if (!s) return `– ${end}`;
  if (e.end === e.start) return s;
  return `${s}–${end}`;
}

// A line about an app's entry: "Geburtstag, wird 36", the list of a task, who comes
export function detailOf(e) {
  if (e.source.type !== 'app') return e.location || '';
  if (e.kind === 'birthday') return e.age ? `${t('cal.birthday')}, ${t('cal.turns', { age: e.age })}` : t('cal.birthday');
  if (e.kind === 'anniversary') return t(e.partnership === 'married' ? 'cal.wedding' : 'cal.anniversary', { n: e.years || '?' });
  return e.detail || '';
}
// Watchlist's episodes and Checkpoint's releases come without a kind: their app's icon
export const iconOf = (e) => ({ task: 'circle', birthday: 'cake', anniversary: 'heart', trip: 'map', place: 'pin', plan: 'users' })[e.kind]
  || (e.source.type === 'app' && { watchlist: 'play', checkpoint: 'flag' }[e.source.id]) || null;
