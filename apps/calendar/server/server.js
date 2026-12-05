import { fileURLToPath } from 'node:url';
import { COLORS, KINDS, openDatabase, REMIND_MINUTES, SOURCE_KINDS, SOURCES } from './db.js';
import { cleanUrl, createFeeds, FeedError, fetchIcs, shownUrl } from './feeds.js';
import { appTargets, eventsBetween } from './events.js';
import { extractOwnEvents, IcsError } from './ics.js';
import { createMeetingNotes } from './notes.js';
import { createReminders, isValidPushEndpoint } from './reminders.js';
import { createOwn, occurrenceOf, ownFields } from './own.js';
import { buildFeed, feedRange } from './subscribe.js';
import { searchEvents } from './search.js';
import { createAuth } from './kit/auth.js';
import { BadRequest, bigJson, createApp, errorHandler, mountAccount, route, serveFrontend, toId } from './kit/http.js';
import { homestackApps, mountLink, mountLinkAction } from './kit/links.js';
import { parseLine } from './quick.js';

const PORT = Number(process.env.PORT || 3076);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const madeFeeds = new Map(); // mode → { at, text }

const store = openDatabase();
const feeds = createFeeds(store.feeds, { onChanged: () => madeFeeds.clear() });
const targets = appTargets();
const own = createOwn(store.own);
const meetingNotes = createMeetingNotes({ store });
const app = createApp({ bigBodies: ['/api/restore', '/api/import/ics'] });
const auth = createAuth({ users: store.users, cookie: 'calendar_session' });

// --- checking what the page sends ---

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366;
const MODES = ['all', 'private', 'work'];
function range({ from, to }) {
  const ok = (d) => typeof d === 'string' && DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (!ok(from) || !ok(to) || to < from || Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > MAX_RANGE_DAYS * 86_400_000) throw new BadRequest('bad_range');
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

const ownerLang = () => store.db.prepare('SELECT lang FROM users ORDER BY id DESC LIMIT 1').get()?.lang || 'de';
const publicUrl = (id) => homestackApps().find((a) => a.id === id)?.url ?? null;
app.get('/ics/:file', route(async (req, res) => {
  const which = store.subscriptions.modeOf(String(req.params.file).replace(/\.ics$/, ''));
  if (!which) return res.status(404).type('text').send('Not found');
  let made = madeFeeds.get(which);
  if (!made || Date.now() - made.at > 5 * 60_000) {
    const { events } = await eventsBetween({ store, feeds, own, targets, mode: which, ...feedRange() });
    made = { at: Date.now(), text: buildFeed({ events, mode: which, lang: ownerLang(), appUrl: publicUrl, calendarUrl: publicUrl('calendar') }) };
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
async function startCard(m) {
  const today = isoDay(new Date());
  const tomorrow = isoDay(new Date(Date.now() + 86_400_000));
  const { events } = await eventsBetween({ store, feeds, own, targets: {}, from: today, to: tomorrow, mode: mode(m) });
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
}
mountLink(app, '/api/link/today', (req) => startCard(req.query.mode), { id: 'calendar' });

// Start's quick capture: POST /api/link/event { text, mode? } → one line (quick.js) becomes an
// appointment of your own, work in work mode, else private; answers with the card again and
// added: { id, title, start, end, all_day, path }
mountLinkAction(app, '/api/link/event', async (req) => {
  const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > 500) throw new BadRequest('bad_text');
  const fields = ownFields({ ...parseLine(text, { today: isoDay(new Date()) }), kind: req.body.mode === 'work' ? 'work' : 'private' });
  const id = store.own.add(fields);
  ownChanged();
  const card = await startCard(req.body.mode);
  return { ...card, added: { id, title: fields.title, start: fields.start, end: fields.end, all_day: fields.all_day, path: `/?day=${fields.start.slice(0, 10)}&event=${encodeURIComponent(`own-${id}#${fields.start}`)}` } };
}, { id: 'calendar' });

// Start's search: your appointments by title and place, 30 days back to 120 ahead (search.js),
// of the mode Start is in (?mode=private|work; without it all)
mountLink(app, '/api/link/search', async (req) => {
  const from = isoDay(new Date(Date.now() - 30 * 86_400_000));
  const to = isoDay(new Date(Date.now() + 119 * 86_400_000));
  const { events } = await eventsBetween({ store, feeds, own, targets: {}, from, to, mode: mode(req.query.mode) });
  return searchEvents(events, req.query.q);
}, { id: 'calendar' });

// Login, logout, /api/me; everything under /api after this needs a login
mountAccount(app, { auth, users: store.users, protect: ['/api'] });

// --- the calendar ---

// GET /api/events?from=YYYY-MM-DD&to=YYYY-MM-DD&mode=all|private|work (at most 366 days)
app.get('/api/events', route(async (req, res) => {
  const { from, to } = range(req.query);
  const answer = await eventsBetween({ store, feeds, own, targets, from, to, mode: mode(req.query.mode) });
  // Which meetings have a note (notes.js); whether notes can be made at all
  const withNotes = store.notes.forEvents(answer.events.filter((e) => e.source.type !== 'app').map((e) => e.uid));
  for (const e of answer.events) if (withNotes.has(e.uid)) e.note = true;
  res.set('Cache-Control', 'no-store').json({ ...answer, notes: meetingNotes.enabled() });
}));

// GET /api/search?q=...&mode=all|private|work (in-app search: 90 days back to a year ahead)
app.get('/api/search', route(async (req, res) => {
  const now = new Date();
  const from = isoDay(new Date(now.getTime() - 90 * 86_400_000));
  const to = isoDay(new Date(now.getTime() + 365 * 86_400_000));
  const appFrom = isoDay(new Date(now.getTime() - 30 * 86_400_000));
  const appTo = isoDay(new Date(now.getTime() + 180 * 86_400_000));
  const { events, sources } = await eventsBetween({ store, feeds, own, targets, from, to, appFrom, appTo, mode: mode(req.query.mode), timeoutMs: 2500 });
  const result = searchEvents(events, req.query.q, now, { limit: 20, details: true });
  res.set('Cache-Control', 'no-store').json({ ...result, sources });
}));

// --- your own appointments (own.js): a repeating one is changed or removed as a whole, or
// with ?only=<the occurrence's uid> just that one: it is left out of the series, and a change
// makes it an appointment of its own ---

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
  if (req.query.only !== undefined) {
    const start = occurrenceOf(row, req.query.only);
    const fields = ownFields({ ...req.body, repeat: '', repeat_until: null });
    const id = store.own.add(fields);
    store.own.skip(row.id, start);
    ownChanged();
    return res.json(store.own.get(id));
  }
  store.own.update(row.id, ownFields(req.body));
  ownChanged();
  res.json(store.own.get(row.id));
});
app.delete('/api/own/:id', (req, res) => {
  const row = ownOr404(req.params.id);
  if (req.query.only !== undefined) store.own.skip(row.id, occurrenceOf(row, req.query.only));
  else store.own.remove(row.id);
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
  madeFeeds.clear();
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
  madeFeeds.clear();
  res.json(feedOut(store.feeds.get(feed.id)));
}));

app.delete('/api/feeds/:id', (req, res) => {
  const feed = feedOr404(req.params.id);
  store.feeds.remove(feed.id);
  feeds.forget(feed.id);
  madeFeeds.clear();
  res.json({ ok: true });
});

// PUT /api/feeds/order { ids: [all feeds' ids, in the new order] }
app.put('/api/feeds/order', (req, res) => {
  const known = new Set(store.feeds.list().map((f) => f.id));
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
  if (ids.length !== known.size || new Set(ids).size !== ids.length || !ids.every((id) => known.has(id))) throw new BadRequest('bad_order');
  store.feeds.reorder(ids);
  res.json({ feeds: store.feeds.list().map(feedOut) });
});

app.post('/api/feeds/refresh', route(async (req, res) => {
  await feeds.refreshAll();
  madeFeeds.clear();
  res.json({ feeds: store.feeds.list().map(feedOut) });
}));

app.post('/api/feeds/:id/refresh', route(async (req, res) => {
  const feed = feedOr404(req.params.id);
  const updated = await feeds.refresh(feed.id);
  madeFeeds.clear();
  res.json(feedOut(updated));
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

// --- meeting reminders (reminders.js): this device's push, how long before, and a test ---

const reminders = createReminders({ store, feeds, own, lang: () => ownerLang() });
reminders.setup();
const pushInfo = () => ({ key: reminders.publicKey(), devices: store.push.count(), minutes: store.push.minutes(), choices: REMIND_MINUTES });
app.get('/api/push', (req, res) => {
  reminders.setOrigin(`${req.protocol}://${req.get('host')}`);
  res.json(pushInfo());
});
// PUT /api/push { minutes: 5 | 10 | 15 | 30 | null (off) }
app.put('/api/push', (req, res) => {
  const m = req.body?.minutes;
  if (m !== null && !REMIND_MINUTES.includes(m)) throw new BadRequest('bad_minutes');
  store.push.setMinutes(m);
  res.json(pushInfo());
});
app.post('/api/push/subscribe', (req, res) => {
  const { endpoint, keys } = req.body || {};
  if (typeof endpoint !== 'string' || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string') throw new BadRequest('bad_push');
  if (endpoint.length > 1000 || !isValidPushEndpoint(endpoint)) throw new BadRequest('bad_push_endpoint');
  store.push.save({ endpoint, p256dh: keys.p256dh.slice(0, 200), auth: keys.auth.slice(0, 100) });
  reminders.setOrigin(`${req.protocol}://${req.get('host')}`);
  res.json(pushInfo());
});
app.post('/api/push/unsubscribe', (req, res) => {
  if (typeof req.body?.endpoint === 'string') store.push.remove(req.body.endpoint);
  res.json(pushInfo());
});
app.post('/api/push/test', route(async (req, res) => {
  res.json({ delivered: await reminders.send({ title: reminders.testText(req.user?.lang), body: '', url: '/settings', tag: 'test' }) });
}));

// --- one-off .ics import, backup export and restore ---

app.post('/api/import/ics', bigJson('15mb'), (req, res) => {
  const raw = typeof req.body?.ics === 'string' ? req.body.ics : '';
  if (!raw.trim()) throw new FeedError('bad_ics');
  const kind = KINDS.includes(req.body?.kind) ? req.body.kind : 'private';
  let parsed;
  try {
    parsed = extractOwnEvents(raw, { kind });
  } catch (err) {
    if (err instanceof IcsError) throw new FeedError('bad_ics');
    throw err;
  }
  const existing = new Set(store.own.list().map((r) => `${r.title.toLowerCase()}|${r.start}|${r.end}|${r.all_day ? 1 : 0}`));
  let added = 0;
  let skipped = 0;
  for (const item of parsed) {
    let fields;
    try {
      fields = ownFields(item);
    } catch {
      skipped++;
      continue;
    }
    const key = `${fields.title.toLowerCase()}|${fields.start}|${fields.end}|${fields.all_day ? 1 : 0}`;
    if (existing.has(key)) {
      skipped++;
      continue;
    }
    store.own.add(fields);
    existing.add(key);
    added++;
  }
  if (added) ownChanged();
  res.json({ added, skipped, total: parsed.length });
});

app.get('/api/export.json', (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.attachment(`calendar-${new Date().toISOString().slice(0, 10)}.json`)
    .json({ app: 'calendar', exportedAt: new Date().toISOString(), ...store.exportAll() });
});

const fetching = process.env.FETCH_FEEDS !== '0';

app.post('/api/restore', bigJson('50mb'), (req, res) => {
  const result = store.restoreAll(req.body);
  feeds.forgetAll();
  ownChanged();
  if (fetching) feeds.refreshAll().catch(() => {});
  res.json(result);
});

serveFrontend(app, distDir);
app.use(errorHandler((err, req, res) => {
  if (err instanceof NotFound) res.status(404).json({ error: 'not_found' });
  else if (err instanceof FeedError) res.status(400).json({ error: err.code });
  else return false;
  return true;
}));

await auth.ensureAdmin();
if (fetching) feeds.start(Number(process.env.FEED_MINUTES || 15));
reminders.start();
const linked = Object.values(targets).filter((t) => t.enabled).map((t) => t.name);
console.log(`Calendars: ${store.feeds.list().length}${fetching ? '' : ' (not fetched: FETCH_FEEDS=0)'}; apps: ${linked.join(', ') || 'none'}`);
app.listen(PORT, () => console.log(`Calendar listening on :${PORT}`));
