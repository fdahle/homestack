import { fileURLToPath } from 'node:url';
import { DATA_DIR, openDatabase } from './db.js';
import { buildCalendar } from './ics.js';
import { createReminders, isValidPushEndpoint } from './reminders.js';
import { createAuth } from './kit/auth.js';
import { BadRequest, bigJson, createApp, errorHandler, mountAccount, route, serveFrontend } from './kit/http.js';
import { askLink, linkTarget } from './kit/links.js';
import { mountLinkApi } from './link.js';

const PORT = Number(process.env.PORT || 3073);
// 0: deleted tasks are never emptied out (like Notizbuch)
const TRASH_DAYS = Number(process.env.TRASH_DAYS || 7);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

const store = openDatabase();
const reminders = createReminders(store);
// A sync after a long time offline may carry many changes: up to 5 MB, read only after the login check
const app = createApp({ bigBodies: ['/api/sync', '/api/restore'] });
const auth = createAuth({ users: store.users, cookie: 'todo_session' });

// The calendar feed is opened by calendar apps, which have no login: the secret address is the key
app.get('/ics/:file', (req, res) => {
  if (!store.isIcsToken(String(req.params.file).replace(/\.ics$/, ''))) return res.status(404).type('text').send('Not found');
  const origin = `${req.protocol}://${req.get('host')}`;
  // Your tasks: no copy in any cache on the way (like Contacts' feed). With an area picked in the
  // settings, only the tasks in its lists (a work phone gets the work area only).
  const area = store.icsArea() && store.tasks.liveAreas().find((a) => a.id === store.icsArea());
  const members = area ? new Set(area.members) : null;
  const tasks = store.tasks.openTasks().filter((x) => !members || members.has(x.list_id));
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, no-store' });
  res.send(buildCalendar({ tasks, lists: store.tasks.listNames(), origin, name: area ? `To-do · ${area.name}` : 'To-do' }));
});

// --- contacts from Contacts, for "@Anna" (CONTACTS_URL, CONTACTS_LINK_TOKEN; Contacts was Stammtisch,
// so STAMMTISCH_URL / STAMMTISCH_LINK_TOKEN still work) ---

// → [{ id, name, nickname, archived }], or null when Contacts isn't set up. Kept for a few minutes;
// when Contacts can't be reached, the last list (stale: true), or throws without one.
const peopleTarget = linkTarget('CONTACTS', 'Contacts');
const peopleApp = peopleTarget.enabled ? peopleTarget : linkTarget('STAMMTISCH', 'Contacts');
let friends = null;
let friendsAt = 0;
async function loadFriends() {
  if (!peopleApp.enabled) return { people: null };
  if (friends && Date.now() - friendsAt <= 5 * 60_000) return { people: friends };
  try {
    const data = await askLink(peopleApp, '/api/link/people', { timeoutMs: 4000 });
    friends = (Array.isArray(data.people) ? data.people : []).map((p) => ({ id: p.id, name: p.name, nickname: p.nickname || null, archived: Boolean(p.archived) }));
    friendsAt = Date.now();
    return { people: friends };
  } catch (err) {
    console.warn(`Contacts from Contacts: ${err.message}`);
    if (!friends) throw err;
    return { people: friends, stale: true };
  }
}

// Contacts (a person's tasks) and Start (the day's tasks) ask with their own tokens (server/link.js);
// Start's quick capture links "@Anna" with the list from Contacts
mountLinkApi(app, { store, people: async () => (await loadFriends().catch(() => ({ people: null }))).people || [] });

// Login, logout, /api/me; everything under /api after this needs a login
mountAccount(app, { auth, users: store.users, protect: ['/api'] });

// --- keeping devices in step (see tasks.js) ---

app.post('/api/sync', bigJson('5mb'), (req, res) => res.json(store.tasks.sync(req.body)));

// GET /api/people → { people: [...] | null, stale? } (loadFriends above)
app.get('/api/people', route(async (req, res) => {
  try {
    res.json(await loadFriends());
  } catch {
    res.status(502).json({ error: 'link_failed' });
  }
}));

// --- settings: reminders and the calendar feed ---

function settings() {
  return {
    trashDays: TRASH_DAYS,
    pushKey: reminders.publicKey(),
    pushDevices: store.push.count(),
    digestHour: reminders.digestHour(),
    icsPath: store.icsToken() ? `/ics/${store.icsToken()}.ics` : null,
    icsArea: store.icsArea(),
  };
}

app.get('/api/settings', (req, res) => {
  // The push services' contact, unless VAPID_SUBJECT names one (reminders.js)
  reminders.setOrigin(`${req.protocol}://${req.get('host')}`);
  res.json(settings());
});

app.patch('/api/settings', (req, res) => {
  const { digestHour, icsArea } = req.body;
  if (digestHour !== undefined) {
    if (digestHour !== null && (!Number.isInteger(digestHour) || digestHour < 0 || digestHour > 23)) throw new BadRequest('bad_hour');
    store.users.setSetting('digest', digestHour === null ? 'off' : digestHour);
  }
  if (icsArea !== undefined) {
    if (icsArea !== null && !store.tasks.liveAreas().some((a) => a.id === icsArea)) throw new BadRequest('bad_area');
    store.setIcsArea(icsArea);
  }
  res.json(settings());
});

// Everything you have, as a file
app.get('/api/export.json', (req, res) => {
  res.set('Cache-Control', 'private, no-store'); // your tasks: no copy in any cache
  res.attachment(`todo-${new Date().toISOString().slice(0, 10)}.json`)
    .json({ app: 'todo', exportedAt: new Date().toISOString(), ...store.tasks.exportAll() });
});

// A backup put back (tasks.js, restore): up to 50 MB, read only after the login check
app.post('/api/restore', bigJson('50mb'), (req, res) => res.json(store.tasks.restore(req.body)));

// A new secret address: the old one stops working (and a feed switched off is on again)
app.post('/api/settings/ics-token', (req, res) => {
  store.resetIcsToken();
  res.json(settings());
});
// The feed off: no address works until a new one is made
app.delete('/api/settings/ics-token', (req, res) => {
  store.icsOff();
  res.json(settings());
});

app.post('/api/push/subscribe', (req, res) => {
  const { endpoint, keys } = req.body;
  if (typeof endpoint !== 'string' || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string') throw new BadRequest('bad_push');
  // Real endpoints are a few hundred characters
  if (endpoint.length > 1000 || !isValidPushEndpoint(endpoint)) throw new BadRequest('bad_push_endpoint');
  store.push.save({ endpoint, p256dh: keys.p256dh.slice(0, 200), auth: keys.auth.slice(0, 100) });
  reminders.setOrigin(`${req.protocol}://${req.get('host')}`);
  res.json(settings());
});

app.post('/api/push/unsubscribe', (req, res) => {
  if (typeof req.body.endpoint === 'string') store.push.remove(req.body.endpoint);
  res.json(settings());
});

app.post('/api/push/test', route(async (req, res) => {
  const delivered = await reminders.send({ title: reminders.testText(req.user.lang), body: '', url: '/settings', tag: 'test' });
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
