import { fileURLToPath } from 'node:url';
import { ownerLang, push, users } from './db.js';
import { createAuth } from './kit/auth.js';
import { BadRequest, bigJson, createApp, errorHandler, mountAccount, route, serveFrontend } from './kit/http.js';
import { ActionError, AREA_APPS, actToday, askToday, MODE_APPS, todayTargets } from './today.js';
import { createPrefs, MODES } from './prefs.js';
import { searchAll } from './search.js';
import { createMorning, isValidPushEndpoint } from './morning.js';

const PORT = Number(process.env.PORT || 3074);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

const app = createApp({ bigBodies: ['/api/restore'] });
const auth = createAuth({ users, cookie: 'start_session' });

// Login, logout, /api/me (with the apps from HOMESTACK_APPS for the tiles); everything under /api after this needs a login
mountAccount(app, { auth, users, protect: ['/api'] });

// Your layouts per mode, the areas and the schedule, the same on every device (prefs.js)
const prefs = createPrefs(users);
app.get('/api/prefs', (req, res) => res.set('Cache-Control', 'no-store').json(prefs.load()));
app.put('/api/prefs', route(async (req, res) => res.json(prefs.save(req.body))));
app.get('/api/export.json', (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.attachment(`start-${new Date().toISOString().slice(0, 10)}.json`).json(prefs.export());
});
app.post('/api/restore', bigJson('1mb'), (req, res) => res.json(prefs.restore(req.body)));

// The area To-do and Notizbuch are asked for in a mode (the page says which mode it's in)
const areaFor = (mode) => (MODES.includes(mode) ? prefs.load().areas[mode] : '');

// "Heute" from the other apps (today.js). The account's name picks whose tasks To-do sends;
// the apps with one library (Contacts, Watchlist, Regal, Checkpoint) send theirs to anyone
// who gets in here, so Start is for you alone (AUTH_PROXY_USERS, README).
const targets = todayTargets();
app.get('/api/today', route(async (req, res) => {
  const area = areaFor(req.query.mode);
  const mode = MODES.includes(req.query.mode) ? req.query.mode : '';
  res.set('Cache-Control', 'no-store').json({ sections: await askToday(targets, req.user.username, { area, mode }), area });
}));

// --- the morning summary (morning.js): this device's push, and a test ---

const morning = createMorning({
  store: { users, push, ownerLang },
  prefs,
  ask: (mode, area) => askToday(targets, process.env.ADMIN_USER || '', { area, mode }),
});
morning.setup();
const pushInfo = () => ({ key: morning.publicKey(), devices: push.count() });
app.get('/api/push', (req, res) => {
  morning.setOrigin(`${req.protocol}://${req.get('host')}`);
  res.json(pushInfo());
});
app.post('/api/push/subscribe', (req, res) => {
  const { endpoint, keys } = req.body || {};
  if (typeof endpoint !== 'string' || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string') throw new BadRequest('bad_push');
  if (endpoint.length > 1000 || !isValidPushEndpoint(endpoint)) throw new BadRequest('bad_push_endpoint');
  push.save({ endpoint, p256dh: keys.p256dh.slice(0, 200), auth: keys.auth.slice(0, 100) });
  res.json(pushInfo());
});
app.post('/api/push/unsubscribe', (req, res) => {
  if (typeof req.body?.endpoint === 'string') push.remove(req.body.endpoint);
  res.json(pushInfo());
});
// Today's summary, now, to every device (a quiet day says so instead of sending nothing)
app.post('/api/push/test', route(async (req, res) => {
  const message = await morning.compose(new Date(), { quiet: true });
  res.json({ delivered: await morning.send(message), message });
}));

// Search across the apps (search.js): GET /api/search?q=…[&mode=private|work][&apps=id,id]
app.get('/api/search', route(async (req, res) => {
  const mode = MODES.includes(req.query.mode) ? req.query.mode : '';
  const exclude = mode ? prefs.load().layouts[mode]?.apps?.hidden || [] : [];
  const apps = typeof req.query.apps === 'string' && req.query.apps.trim()
    ? req.query.apps.split(',').map((s) => s.trim()).filter(Boolean)
    : null;
  res.set('Cache-Control', 'no-store').json(await searchAll(targets, req.query.q, { exclude, apps, mode, area: areaFor(mode) }));
}));

// A card that writes (Puls: a meal, a habit, the weight; To-do: a task, a tick; Notizbuch: a
// note): passed on, the card comes back. `mode` in the body becomes the area for To-do and Notizbuch.
app.post('/api/today/:app/:action', route(async (req, res) => {
  const { mode, area: _, ...body } = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (AREA_APPS.includes(req.params.app) && areaFor(mode)) body.area = areaFor(mode);
  // Calendar: a quick appointment lands on the side Start is on
  if (MODE_APPS.includes(req.params.app) && MODES.includes(mode)) body.mode = mode;
  res.set('Cache-Control', 'no-store').json(await actToday(targets, req.params.app, req.params.action, body, req.user.username));
}));

serveFrontend(app, distDir);
app.use(errorHandler((err, req, res) => {
  if (!(err instanceof ActionError)) return false;
  res.status(err.status).json({ error: err.code });
  return true;
}));

await auth.ensureAdmin();
if (!targets.length) console.warn('No app set up for "Heute" (HOMESTACK_LINK_SECRET, or TODO_LINK_TOKEN, NOTIZBUCH_LINK_TOKEN, …): Start shows the apps only.');
else console.log(`Heute from: ${targets.map((t) => t.name).join(', ')}`);
morning.start();
app.listen(PORT, () => console.log(`Start listening on :${PORT}`));
