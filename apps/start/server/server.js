import { fileURLToPath } from 'node:url';
import { users } from './db.js';
import { createAuth } from './kit/auth.js';
import { createApp, errorHandler, mountAccount, route, serveFrontend } from './kit/http.js';
import { ActionError, actToday, askToday, todayTargets } from './today.js';

const PORT = Number(process.env.PORT || 3074);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

const app = createApp();
const auth = createAuth({ users, cookie: 'start_session' });

// Login, logout, /api/me (with the apps from HOMESTACK_APPS for the tiles); everything under /api after this needs a login
mountAccount(app, { auth, users, protect: ['/api'] });

// "Heute" from the other apps (today.js). The account's name picks whose tasks To-do sends;
// the apps with one library (Stammtisch, Watchlist, Regal, Checkpoint) send theirs to anyone
// who gets in here, so Start is for you alone (AUTH_PROXY_USERS, README).
const targets = todayTargets();
app.get('/api/today', route(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ sections: await askToday(targets, req.user.username) });
}));

// A card that writes (Puls: a meal, a habit, the weight): passed on, the card comes back
app.post('/api/today/:app/:action', route(async (req, res) => {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  res.set('Cache-Control', 'no-store').json(await actToday(targets, req.params.app, req.params.action, body, req.user.username));
}));

serveFrontend(app, distDir);
app.use(errorHandler((err, req, res) => {
  if (!(err instanceof ActionError)) return false;
  res.status(err.status).json({ error: err.code });
  return true;
}));

await auth.ensureAdmin();
if (!targets.length) console.warn('No app set up for "Heute" (HOMESTACK_LINK_SECRET, or TODO_LINK_TOKEN, STAMMTISCH_LINK_TOKEN, …): Start shows the apps only.');
else console.log(`Heute from: ${targets.map((t) => t.name).join(', ')}`);
app.listen(PORT, () => console.log(`Start listening on :${PORT}`));
