import { fileURLToPath } from 'node:url';
import { COLORS, KINDS, openDatabase, SOURCE_KINDS, SOURCES } from './db.js';
import { cleanUrl, createFeeds, FeedError, fetchIcs, shownUrl } from './feeds.js';
import { appTargets, eventsBetween } from './events.js';
import { createMeetingNotes } from './notes.js';
import { createOwn, ownFields } from './own.js';
import { buildFeed, feedRange } from './subscribe.js';
import { searchEvents } from './search.js';
import { createAuth } from './kit/auth.js';
import { BadRequest, createApp, errorHandler, mountAccount, route, serveFrontend, toId } from './kit/http.js';
import { homestackApps, mountLink } from './kit/links.js';

const PORT = Number(process.env.PORT || 3076);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

const store = openDatabase();
const feeds = createFeeds(store.feeds);
const targets = appTargets();
const own = createOwn(store.own);
const meetingNotes = createMeetingNotes({ store });
const app = createApp();
const auth = createAuth({ users: store.users, cookie: 'termine_session' });

// --- checking what the page sends ---

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MODES = ['all', 'private', 'work'];
function range({ from, to }) {
  const ok = (d) => typeof d === 'string' && DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (!ok(from) || !ok(to) || to < from || Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 120 * 86_400_000) throw new BadRequest('bad_range');
  return { from, to };
}
const mode = (m) => (MODES.includes(m) ? m : 'all');
function feedFields(body, { partial = false } = {}) {
  const out = {};
  if (!partial || 'name' in body) {
    out.name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
    if (!out.name) throw new BadRequest('bad_name');
  }
  if (!partial || 'kind' in body) {
    out.kind = body.kind ?? 'private';
    if (!KINDS.includes(out.kind)) throw new BadRequest('bad_kind');
  }
  if (!partial || 'color' in body) {
    out.color = body.color ?? 'blue';
    if (!COLORS.includes(out.color)) throw new BadRequest('bad_color');
  }
  return out;
}
// A feed as the page sees it: the address shortened, never the secret part
const feedOut = (f) => f && ({ id: f.id, name: f.name, kind: f.kind, color: f.color, address: shownUrl(f.url), fetched_at: f.fetched_at, checked_at: f.checked_at, error: f.error });
class NotFound extends Error {}
const feedOr404 = (id) => {
  const feed = store.feeds.get(toId(id));
  if (!feed) throw new NotFound();
  return feed;
};

// --- the feed for your phone's calendar: everything of a mode at one secret address, which
// calendar apps fetch without a login (subscribe.js). Made at most every 5 minutes. ---

const madeFeeds = new Map(); // mode → { at, text }
const ownerLang = () => store.db.prepare('SELECT lang FROM users ORDER BY id DESC LIMIT 1').get()?.lang || 'de';
const publicUrl = (id) => homestackApps().find((a) => a.id === id)?.url ?? null;
app.get('/ics/:file', route(async (req, res) => {
  const which = store.subscriptions.modeOf(String(req.params.file).replace(/\.ics$/, ''));
  if (!which) return res.status(404).type('text').send('Not found');
  let made = madeFeeds.get(which);
  if (!made || Date.now() - made.at > 5 * 60_000) {
    const { events } = await eventsBetween({ store, feeds, own, targets, mode: which, ...feedRange() });
    made = { at: Date.now(), text: buildFeed({ events, mode: which, lang: ownerLang(), appUrl: publicUrl, termineUrl: publicUrl('termine') }) };
    madeFeeds.set(which, made);
  }
  // Your calendars: no copy in any cache on the way (like To-do's and Stammtisch's feeds)
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, no-store' }).send(made.text);
}));

// --- Start's card: today's and tomorrow's events from your calendars and your own (not the
// apps: Start asks those itself), server to server before the login; the token is the key
// (kit/links.js). path opens the event here. ---

const isoDay = (d) => d.toLocaleDateString('sv-SE', { timeZone: process.env.TZ || undefined });
const eventPath = (e, day = e.start.slice(0, 10)) => `/?day=${day}&event=${encodeURIComponent(e.uid)}`;
mountLink(app, '/api/link/today', async (req) => {
  const today = isoDay(new Date());
  const tomorrow = isoDay(new Date(Date.now() + 86_400_000));
  const { events } = await eventsBetween({ store, feeds, own, targets: {}, from: today, to: tomorrow, mode: mode(req.query.mode) });
  const now = new Date();
  // What's still to come today (all-day ones and those not over), then tomorrow's
  const upcoming = events.filter((e) => (e.all_day ? e.end >= today : new Date(e.end) > now));
  return {
    today,
    events: upcoming.slice(0, 10).map(({ uid, title, start, end, all_day: allDay, location, meeting }) => ({
      uid, title, start, end, all_day: allDay, location, meeting, path: eventPath({ uid, start }, start.slice(0, 10) < today ? today : start.slice(0, 10)),
    })),
    more: Math.max(0, upcoming.length - 10),
  };
}, { id: 'termine' });

// Start's search: your appointments by title and place, 30 days back to 120 ahead (search.js)
mountLink(app, '/api/link/search', async (req) => {
  const from = isoDay(new Date(Date.now() - 30 * 86_400_000));
  const to = isoDay(new Date(Date.now() + 119 * 86_400_000));
  const { events } = await eventsBetween({ store, feeds, own, targets: {}, from, to, mode: 'all' });
  return searchEvents(events, req.query.q);
}, { id: 'termine' });

// Login, logout, /api/me; everything under /api after this needs a login
mountAccount(app, { auth, users: store.users, protect: ['/api'] });

// --- the calendar ---

// GET /api/events?from=YYYY-MM-DD&to=YYYY-MM-DD&mode=all|private|work (at most 120 days)
app.get('/api/events', route(async (req, res) => {
  const { from, to } = range(req.query);
  const answer = await eventsBetween({ store, feeds, own, targets, from, to, mode: mode(req.query.mode) });
  // Which meetings have a note (notes.js); whether notes can be made at all
  const withNotes = store.notes.forEvents(answer.events.filter((e) => e.source.type !== 'app').map((e) => e.uid));
  for (const e of answer.events) if (withNotes.has(e.uid)) e.note = true;
  res.set('Cache-Control', 'no-store').json({ ...answer, notes: meetingNotes.enabled() });
}));

// --- your own appointments (own.js): a repeating one is changed or removed as a whole ---

const ownOr404 = (id) => {
  const row = store.own.get(toId(id));
  if (!row) throw new NotFound();
  return row;
};
const ownChanged = () => {
  own.changed();
  madeFeeds.clear();
};
app.get('/api/own/:id', (req, res) => res.json(ownOr404(req.params.id)));
app.post('/api/own', (req, res) => {
  const id = store.own.add(ownFields(req.body));
  ownChanged();
  res.status(201).json(store.own.get(id));
});
app.put('/api/own/:id', (req, res) => {
  const row = ownOr404(req.params.id);
  store.own.update(row.id, ownFields(req.body));
  ownChanged();
  res.json(store.own.get(row.id));
});
app.delete('/api/own/:id', (req, res) => {
  const row = ownOr404(req.params.id);
  store.own.remove(row.id);
  ownChanged();
  res.json({ ok: true });
});

// --- notes on meetings, in Notizbuch (notes.js) ---

const notizbuchDown = (err) => {
  console.warn(`Notes: ${err.message}`);
  return new FeedError('notes_unreachable');
};
// GET /api/notes?uid=<event uid> → { note, previous }
app.get('/api/notes', route(async (req, res) => {
  if (!meetingNotes.enabled()) throw new NotFound();
  try {
    res.set('Cache-Control', 'no-store').json(await meetingNotes.forEvent(String(req.query.uid || '')));
  } catch (err) {
    throw notizbuchDown(err);
  }
}));
// POST /api/notes { uid, title, start, when, location, feed, lang } → the note
app.post('/api/notes', route(async (req, res) => {
  if (!meetingNotes.enabled()) throw new NotFound();
  try {
    res.json(await meetingNotes.create(req.body || {}));
  } catch (err) {
    if (err instanceof BadRequest) throw err;
    throw notizbuchDown(err);
  }
}));

// --- your calendars and the apps, for the settings ---

app.get('/api/feeds', (req, res) => {
  const kinds = store.sources.get();
  res.json({
    feeds: store.feeds.list().map(feedOut),
    sources: SOURCES.map((id) => ({ id, kind: kinds[id], available: targets[id].enabled })),
    todo_work_area: store.sources.workArea(),
    own_color: store.own.color(),
    colors: COLORS,
  });
});

// A new calendar: fetched at once, so a wrong address says so now and isn't saved
app.post('/api/feeds', route(async (req, res) => {
  const fields = feedFields(req.body);
  const url = cleanUrl(req.body.url);
  const got = await fetchIcs(url);
  const id = store.feeds.add({ ...fields, url, ics: got.ics, etag: got.etag, lastModified: got.lastModified });
  res.status(201).json(feedOut(store.feeds.get(id)));
}));

app.patch('/api/feeds/:id', route(async (req, res) => {
  const feed = feedOr404(req.params.id);
  const fields = feedFields(req.body, { partial: true });
  if (typeof req.body.url === 'string' && req.body.url.trim()) {
    // A new address is checked like a new calendar
    const url = cleanUrl(req.body.url);
    const got = await fetchIcs(url);
    store.feeds.update(feed.id, { ...fields, url });
    store.feeds.saveCopy(feed.id, got);
    feeds.forget(feed.id);
  } else {
    store.feeds.update(feed.id, fields);
  }
  res.json(feedOut(store.feeds.get(feed.id)));
}));

app.delete('/api/feeds/:id', (req, res) => {
  const feed = feedOr404(req.params.id);
  store.feeds.remove(feed.id);
  feeds.forget(feed.id);
  res.json({ ok: true });
});

app.post('/api/feeds/:id/refresh', route(async (req, res) => {
  const feed = feedOr404(req.params.id);
  res.json(feedOut(await feeds.refresh(feed.id)));
}));

// { todo: 'both', stammtisch: 'private', fernweh: 'off', todo_work_area: 'Arbeit' }
app.put('/api/sources', (req, res) => {
  const next = {};
  for (const id of SOURCES) {
    if (!(id in (req.body || {}))) continue;
    if (!SOURCE_KINDS.includes(req.body[id])) throw new BadRequest('bad_kind');
    next[id] = req.body[id];
  }
  if ('todo_work_area' in (req.body || {})) {
    if (typeof req.body.todo_work_area !== 'string' || req.body.todo_work_area.trim().length > 40) throw new BadRequest('bad_area');
    store.sources.setWorkArea(req.body.todo_work_area);
  }
  if ('own_color' in (req.body || {})) {
    if (!COLORS.includes(req.body.own_color)) throw new BadRequest('bad_color');
    store.own.setColor(req.body.own_color);
  }
  madeFeeds.clear();
  res.json({ ...store.sources.set(next), todo_work_area: store.sources.workArea(), own_color: store.own.color() });
});

// --- the feed's secret addresses, one per mode (subscribe.js): made, made again, switched off ---

const FEED_MODES = ['all', 'private', 'work'];
const subscriptionsOut = () => Object.fromEntries(Object.entries(store.subscriptions.get()).map(([m, token]) => [m, token ? `/ics/${token}.ics` : null]));
const feedMode = (m) => {
  if (!FEED_MODES.includes(m)) throw new NotFound();
  return m;
};
app.get('/api/subscriptions', (req, res) => res.set('Cache-Control', 'no-store').json(subscriptionsOut()));
app.post('/api/subscriptions/:mode', (req, res) => {
  store.subscriptions.renew(feedMode(req.params.mode));
  res.set('Cache-Control', 'no-store').json(subscriptionsOut());
});
app.delete('/api/subscriptions/:mode', (req, res) => {
  store.subscriptions.remove(feedMode(req.params.mode));
  res.json(subscriptionsOut());
});

serveFrontend(app, distDir);
app.use(errorHandler((err, req, res) => {
  if (err instanceof NotFound) res.status(404).json({ error: 'not_found' });
  else if (err instanceof FeedError) res.status(400).json({ error: err.code });
  else return false;
  return true;
}));

await auth.ensureAdmin();
const fetching = process.env.FETCH_FEEDS !== '0';
if (fetching) feeds.start(Number(process.env.FEED_MINUTES || 15));
const linked = Object.values(targets).filter((t) => t.enabled).map((t) => t.name);
console.log(`Calendars: ${store.feeds.list().length}${fetching ? '' : ' (not fetched: FETCH_FEEDS=0)'}; apps: ${linked.join(', ') || 'none'}`);
app.listen(PORT, () => console.log(`Termine listening on :${PORT}`));
