import { fileURLToPath } from 'node:url';
import { users } from './db.js';
import { createAuth } from './kit/auth.js';
import { createApp, errorHandler, mountAccount, route, serveFrontend } from './kit/http.js';
import { ActionError, AREA_APPS, actToday, askToday, todayTargets } from './today.js';
import { createPrefs, MODES } from './prefs.js';

const PORT = Number(process.env.PORT || 3074);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

const app = createApp();
const auth = createAuth({ users, cookie: 'start_session' });

// Login, logout, /api/me (with the apps from HOMESTACK_APPS for the tiles); everything under /api after this needs a login
mountAccount(app, { auth, users, protect: ['/api'] });

// Your layouts per mode, the areas and the schedule, the same on every device (prefs.js)
const prefs = createPrefs(users);
app.get('/api/prefs', (req, res) => res.set('Cache-Control', 'no-store').json(prefs.load()));
app.put('/api/prefs', route(async (req, res) => res.json(prefs.save(req.body))));

// The area To-do and Notizbuch are asked for in a mode (the page says which mode it's in)
const areaFor = (mode) => (MODES.includes(mode) ? prefs.load().areas[mode] : '');

// "Heute" from the other apps (today.js). The account's name picks whose tasks To-do sends;
// the apps with one library (Stammtisch, Watchlist, Regal, Checkpoint) send theirs to anyone
// who gets in here, so Start is for you alone (AUTH_PROXY_USERS, README).
const targets = todayTargets();
app.get('/api/today', route(async (req, res) => {
  const area = areaFor(req.query.mode);
  const mode = MODES.includes(req.query.mode) ? req.query.mode : '';
  res.set('Cache-Control', 'no-store').json({ sections: await askToday(targets, req.user.username, { area, mode }), area });
}));

// A card that writes (Puls: a meal, a habit, the weight; To-do: a task, a tick; Notizbuch: a
// note): passed on, the card comes back. `mode` in the body becomes the area for To-do and Notizbuch.
app.post('/api/today/:app/:action', route(async (req, res) => {
  const { mode, area: _, ...body } = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (AREA_APPS.includes(req.params.app) && areaFor(mode)) body.area = areaFor(mode);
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
app.listen(PORT, () => console.log(`Start listening on :${PORT}`));
