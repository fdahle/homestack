import { fileURLToPath } from 'node:url';
import { DATA_DIR, openDatabase } from './db.js';
import { buildCalendar } from './ics.js';
import { createReminders, isValidPushEndpoint } from './reminders.js';
import { createAuth } from './kit/auth.js';
import { BadRequest, bigJson, createApp, errorHandler, mountAccount, route, serveFrontend } from './kit/http.js';
import { askLink, linkTarget } from './kit/links.js';
import { friendsAccess, mountLinkApi } from './link.js';

const PORT = Number(process.env.PORT || 3073);
// 0: deleted tasks are never emptied out (like Notizbuch)
const TRASH_DAYS = Number(process.env.TRASH_DAYS || 7);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

const store = openDatabase();
const reminders = createReminders(store);
// A sync after a long time offline may carry many changes: up to 5 MB, read only after the login check
const app = createApp({ bigBodies: ['/api/sync'] });
const auth = createAuth({ users: store.users, cookie: 'todo_session' });

// The calendar feed is opened by calendar apps, which have no login: the secret address is the key
app.get('/ics/:file', (req, res) => {
  const userId = store.userByIcsToken(String(req.params.file).replace(/\.ics$/, ''));
  if (!userId) return res.status(404).type('text').send('Not found');
  const origin = `${req.protocol}://${req.get('host')}`;
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, no-cache' });
  res.send(buildCalendar({ tasks: store.tasks.openTasks(userId), lists: store.tasks.listNames(userId), origin }));
});

// Stammtisch (a friend's tasks) and Start (the day's tasks) ask with their own tokens (server/link.js)
mountLinkApi(app, { store });

// Login, logout, /api/me; everything under /api after this needs a login
mountAccount(app, { auth, users: store.users, protect: ['/api'] });

// --- keeping devices in step (see tasks.js) ---

app.post('/api/sync', bigJson('5mb'), (req, res) => res.json(store.tasks.sync(req.user.id, req.body)));

// --- friends from Stammtisch, for "@Anna" (STAMMTISCH_URL, STAMMTISCH_LINK_TOKEN) ---

// → { people: [{ id, name, nickname, archived }] }, or { people: null } when Stammtisch isn't set
// up. Kept for a few minutes; when Stammtisch can't be reached, the last list (stale: true).
// Only for the accounts allowed to see them (link.js, friendsAccess); others get an empty list.
const stammtisch = linkTarget('STAMMTISCH', 'Stammtisch');
const seesFriends = friendsAccess(store);
let friends = null;
let friendsAt = 0;
app.get('/api/people', route(async (req, res) => {
  if (!stammtisch.enabled) return res.json({ people: null });
  if (!seesFriends(req.user)) return res.json({ people: [] });
  if (!friends || Date.now() - friendsAt > 5 * 60_000) {
    try {
      const data = await askLink(stammtisch, '/api/link/people');
      friends = (Array.isArray(data.people) ? data.people : []).map((p) => ({ id: p.id, name: p.name, nickname: p.nickname || null, archived: Boolean(p.archived) }));
      friendsAt = Date.now();
    } catch (err) {
      console.warn(`Friends from Stammtisch: ${err.message}`);
      if (!friends) return res.status(502).json({ error: 'link_failed' });
      return res.json({ people: friends, stale: true });
    }
  }
  res.json({ people: friends });
}));

// --- settings: reminders and the calendar feed ---

function settings(userId) {
  return {
    trashDays: TRASH_DAYS,
    pushKey: reminders.publicKey(),
    pushDevices: store.push.count(userId),
    digestHour: reminders.digestHour(userId),
    icsPath: `/ics/${store.icsToken(userId)}.ics`,
  };
}

app.get('/api/settings', (req, res) => {
  // The push services' contact, unless VAPID_SUBJECT names one (reminders.js)
  reminders.setOrigin(`${req.protocol}://${req.get('host')}`);
  res.json(settings(req.user.id));
});

app.patch('/api/settings', (req, res) => {
  const { digestHour } = req.body;
  if (digestHour !== undefined) {
    if (digestHour !== null && (!Number.isInteger(digestHour) || digestHour < 0 || digestHour > 23)) throw new BadRequest('bad_hour');
    store.setUserSetting('digest', req.user.id, digestHour === null ? 'off' : digestHour);
  }
  res.json(settings(req.user.id));
});

// A new secret address: the old one stops working
app.post('/api/settings/ics-token', (req, res) => {
  store.resetIcsToken(req.user.id);
  res.json(settings(req.user.id));
});

app.post('/api/push/subscribe', (req, res) => {
  const { endpoint, keys } = req.body;
  if (typeof endpoint !== 'string' || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string') throw new BadRequest('bad_push');
  // Real endpoints are a few hundred characters
  if (endpoint.length > 1000 || !isValidPushEndpoint(endpoint)) throw new BadRequest('bad_push_endpoint');
  if (!store.push.save(req.user.id, { endpoint, p256dh: keys.p256dh.slice(0, 200), auth: keys.auth.slice(0, 100) })) throw new BadRequest('push_taken');
  reminders.setOrigin(`${req.protocol}://${req.get('host')}`);
  res.json(settings(req.user.id));
});

app.post('/api/push/unsubscribe', (req, res) => {
  if (typeof req.body.endpoint === 'string') store.push.remove(req.body.endpoint, req.user.id);
  res.json(settings(req.user.id));
});

app.post('/api/push/test', route(async (req, res) => {
  const delivered = await reminders.send(req.user.id, { title: reminders.testText(req.user.id), body: '', url: '/settings', tag: 'test' });
  res.json({ delivered });
}));

serveFrontend(app, distDir);
app.use(errorHandler());

await auth.ensureAdmin();
reminders.setup();
app.listen(PORT, () => console.log(`To-do listening on :${PORT} (data in ${DATA_DIR})`));
reminders.start();

const emptyTrash = () => {
  try {
    store.tasks.emptyOldTrash(TRASH_DAYS);
  } catch (err) {
    console.error('Emptying the trash:', err);
  }
};
if (TRASH_DAYS > 0) {
  emptyTrash();
  setInterval(emptyTrash, 3600_000).unref();
}
