import { fileURLToPath } from 'node:url';
import { DATA_DIR, openDatabase } from './db.js';
import { buildCalendar } from './ics.js';
import { createReminders, isValidPushEndpoint } from './reminders.js';
import { createAuth } from './kit/auth.js';
import { BadRequest, bigJson, createApp, errorHandler, mountAccount, route, serveFrontend } from './kit/http.js';
import { askLink, linkTarget, mountLink } from './kit/links.js';

const PORT = Number(process.env.PORT || 3073);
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

// Stammtisch asks for the tasks about a friend, with its own token (LINK_TOKEN, kit/links.js):
//   GET /api/link/tasks?person=<friend id>&user=<username>
//   → { tasks: [{ id, title, due_date, due_time, priority, done_at, list }] } (open ones, then the last 5 done)
// The account is the one with that name (behind Authelia it's the same name in every app).
mountLink(app, '/api/link/tasks', (req) => {
  const person = Number(req.query.person);
  if (!Number.isInteger(person) || person < 1) throw new BadRequest('bad_person');
  const user = store.users.getUserByName(String(req.query.user || ''));
  if (!user) return { tasks: [], user: false };
  const lists = store.tasks.listNames(user.id);
  return {
    tasks: store.tasks.tasksAbout(user.id, person).map((x) => ({
      id: x.id, title: x.title, due_date: x.due_date, due_time: x.due_time, priority: x.priority, done_at: x.done_at, list: lists.get(x.list_id) || null,
    })),
  };
});

// Login, logout, /api/me; everything under /api after this needs a login
mountAccount(app, { auth, users: store.users, protect: ['/api'] });

// --- keeping devices in step (see tasks.js) ---

app.post('/api/sync', bigJson('5mb'), (req, res) => res.json(store.tasks.sync(req.user.id, req.body)));

// --- friends from Stammtisch, for "@Anna" (STAMMTISCH_URL, STAMMTISCH_LINK_TOKEN) ---

// → { people: [{ id, name, nickname, archived }] }, or { people: null } when Stammtisch isn't set
// up. Kept for a few minutes; when Stammtisch can't be reached, the last list (stale: true).
const stammtisch = linkTarget('STAMMTISCH', 'Stammtisch');
let friends = null;
let friendsAt = 0;
app.get('/api/people', route(async (req, res) => {
  if (!stammtisch.enabled) return res.json({ people: null });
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

app.get('/api/settings', (req, res) => res.json(settings(req.user.id)));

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
emptyTrash();
setInterval(emptyTrash, 3600_000).unref();
