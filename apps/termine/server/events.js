// The events of a range, from your calendars, your own appointments and the homestack apps,
// for a mode: 'all' everything, 'private' / 'work' the calendars and own appointments of that
// kind and the apps set to it (or both).
//
//   → { events: [event], sources: [{ type: 'feed' | 'own' | 'app', id, name, color?, kind, error? }] }
//   event: { uid, title, start, end, all_day, location, description, url, meeting,
//            source: { type, id }, kind?, detail?, path?, repeat? }
//   An own appointment: source { type: 'own', id: its id }, uid 'own-<id>#<start>'; repeat: how it repeats.
//   An app's entry: path is the app's own (the page puts its address in front); kind says what it
//   is (task, plan, birthday, anniversary, trip, place), detail a line under the title.
//
// The apps are asked over the Docker network (GET /api/link/calendar?from=&to=, kit/links.js);
// one that doesn't answer is named with error: 'unreachable', the rest still come.

import { askLink, linkTarget } from './kit/links.js';
import { KINDS, SOURCES } from './db.js';
import { ownId } from './own.js';

const NAMES = { todo: 'To-do', stammtisch: 'Stammtisch', stammbaum: 'Stammbaum', fernweh: 'Fernweh' };

export const appTargets = (env = process.env) => Object.fromEntries(SOURCES.map((id) => [id, linkTarget(id.toUpperCase(), NAMES[id], env)]));

const wanted = (kind, mode) => mode === 'all' || kind === mode || kind === 'both';

const pad = (n) => String(n).padStart(2, '0');
const dayAfter = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
// Midnight of a day in the server's zone (Node reads TZ for local time)
export const localMidnight = (iso) => new Date(`${iso}T00:00:00`);

// An app's entry as an event: a day (all day), or a time on it (an hour long, for the week view)
function fromApp(app, e) {
  const time = typeof e.time === 'string' && /^\d{2}:\d{2}/.test(e.time) ? e.time.slice(0, 5) : null;
  const date = String(e.date);
  let end = typeof e.end_date === 'string' && e.end_date >= date ? e.end_date : date;
  if (time) {
    const h = Math.min(23, Number(time.slice(0, 2)) + 1);
    end = `${date}T${pad(h)}:${time.slice(3, 5)}`;
  }
  return {
    uid: `${app}:${e.id}`,
    title: String(e.title || ''),
    start: time ? `${date}T${time}` : date,
    end,
    all_day: !time,
    location: '',
    description: '',
    url: null,
    meeting: null,
    detail: typeof e.detail === 'string' ? e.detail : '',
    kind: e.kind || (app === 'todo' ? 'task' : null),
    ...(Number.isInteger(e.age) && { age: e.age }),
    // An anniversary (Stammbaum): how many years, married or together
    ...(Number.isInteger(e.years) && { years: e.years }),
    ...(['married', 'together'].includes(e.partnership) && { partnership: e.partnership }),
    path: typeof e.path === 'string' && e.path.startsWith('/') ? e.path : null,
    source: { type: 'app', id: app },
  };
}

// from, to: 'YYYY-MM-DD', both included. own: own.js's createOwn() (without it, no own
// appointments). appFrom / appTo: a shorter range for the apps (they answer 120 days at most).
export async function eventsBetween({ store, feeds, own, targets, from, to, appFrom = from, appTo = to, mode = 'all', fetch, timeoutMs = 5000 }) {
  const start = localMidnight(from);
  const end = localMidnight(dayAfter(to));
  const events = [];
  const sources = [];

  for (const feed of store.feeds.list()) {
    const on = wanted(feed.kind, mode);
    sources.push({ type: 'feed', id: feed.id, name: feed.name, color: feed.color, kind: feed.kind, on, error: feed.error || null });
    if (!on) continue;
    const cal = feeds.calendarOf(feed.id);
    if (!cal) continue;
    for (const e of cal.between(start, end)) events.push({ ...e, source: { type: 'feed', id: feed.id } });
  }

  if (own) {
    sources.push({ type: 'own', id: 'own', name: '', color: store.own.color(), kind: 'both', on: true, error: null });
    const repeats = new Map(store.own.list().map((r) => [r.id, r.repeat]));
    for (const kind of KINDS) {
      if (!wanted(kind, mode)) continue;
      for (const e of own.calendar(kind)?.between(start, end) ?? []) {
        const id = ownId(e.uid);
        if (id) events.push({ ...e, url: null, ...(repeats.get(id) && { repeat: repeats.get(id) }), side: kind, source: { type: 'own', id } });
      }
    }
  }

  const kinds = store.sources.get();
  await Promise.all(Object.entries(targets).map(async ([app, target]) => {
    if (!target.enabled) return;
    const kind = kinds[app];
    const on = kind !== 'off' && wanted(kind, mode);
    const source = { type: 'app', id: app, name: NAMES[app], kind, on, error: null };
    sources.push(source);
    if (!on) return;
    try {
      // At work, To-do's tasks of its work area only (as Start asks it)
      const area = app === 'todo' && mode === 'work' ? store.sources.workArea() : '';
      const query = `from=${appFrom}&to=${appTo}${area ? `&area=${encodeURIComponent(area)}` : ''}`;
      const answer = await askLink(target, `/api/link/calendar?${query}`, { fetch, timeoutMs });
      for (const e of Array.isArray(answer.events) ? answer.events : []) {
        if (typeof e?.date === 'string' && e.date <= appTo && (e.end_date || e.date) >= appFrom) events.push(fromApp(app, e));
      }
    } catch (err) {
      console.warn(`Termine: ${err.message}`);
      source.error = 'unreachable';
    }
  }));

  events.sort((a, b) => a.start.slice(0, 10).localeCompare(b.start.slice(0, 10)) || Number(b.all_day) - Number(a.all_day) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  const order = { feed: 0, own: 1, app: 2 };
  sources.sort((a, b) => order[a.type] - order[b.type] || (a.type === 'app' ? SOURCES.indexOf(a.id) - SOURCES.indexOf(b.id) : 0));
  return { events, sources };
}
