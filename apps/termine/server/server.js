import { fileURLToPath } from 'node:url';
import { COLORS, KINDS, openDatabase, SOURCE_KINDS, SOURCES } from './db.js';
import { cleanUrl, createFeeds, FeedError, fetchIcs, shownUrl } from './feeds.js';
import { appTargets, eventsBetween } from './events.js';
import { createMeetingNotes } from './notes.js';
import { searchEvents } from './search.js';
import { createAuth } from './kit/auth.js';
import { BadRequest, createApp, errorHandler, mountAccount, route, serveFrontend, toId } from './kit/http.js';
import { mountLink } from './kit/links.js';

const PORT = Number(process.env.PORT || 3076);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

const store = openDatabase();
const feeds = createFeeds(store.feeds);
const targets = appTargets();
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

// --- Start's card: today's and tomorrow's events from your calendars (not the apps: Start asks
// those itself), server to server before the login; the token is the key (kit/links.js) ---

const isoDay = (d) => d.toLocaleDateString('sv-SE', { timeZone: process.env.TZ || undefined });
mountLink(app, '/api/link/today', async (req) => {
  const today = isoDay(new Date());
  const tomorrow = isoDay(new Date(Date.now() + 86_400_000));
  const { events } = await eventsBetween({ store, feeds, targets: {}, from: today, to: tomorrow, mode: mode(req.query.mode) });
  const now = new Date();
  // What's still to come today (all-day ones and those not over), then tomorrow's
  const upcoming = events.filter((e) => (e.all_day ? e.end >= today : new Date(e.end) > now));
  return {
    today,
    events: upcoming.slice(0, 10).map(({ uid, title, start, end, all_day: allDay, location, meeting }) => ({ uid, title, start, end, all_day: allDay, location, meeting })),
    more: Math.max(0, upcoming.length - 10),
  };
}, { id: 'termine' });

// Start's search: your appointments by title and place, 30 days back to 120 ahead (search.js)
mountLink(app, '/api/link/search', async (req) => {
  const from = isoDay(new Date(Date.now() - 30 * 86_400_000));
  const to = isoDay(new Date(Date.now() + 119 * 86_400_000));
  const { events } = await eventsBetween({ store, feeds, targets: {}, from, to, mode: 'all' });
  return searchEvents(events, req.query.q);
}, { id: 'termine' });

// Login, logout, /api/me; everything under /api after this needs a login
mountAccount(app, { auth, users: store.users, protect: ['/api'] });

// --- the calendar ---

// GET /api/events?from=YYYY-MM-DD&to=YYYY-MM-DD&mode=all|private|work (at most 120 days)
app.get('/api/events', route(async (req, res) => {
  const { from, to } = range(req.query);
  const answer = await eventsBetween({ store, feeds, targets, from, to, mode: mode(req.query.mode) });
  // Which meetings have a note (notes.js); whether notes can be made at all
  const withNotes = store.notes.forEvents(answer.events.filter((e) => e.source.type === 'feed').map((e) => e.uid));
  for (const e of answer.events) if (withNotes.has(e.uid)) e.note = true;
  res.set('Cache-Control', 'no-store').json({ ...answer, notes: meetingNotes.enabled() });
}));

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
  res.json({ ...store.sources.set(next), todo_work_area: store.sources.workArea() });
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
