import { fileURLToPath } from 'node:url';
import { DATA_DIR, openDatabase } from './db.js';
import { aiEnabled, estimateMeal, EstimateError, scanLabel, scanMeal } from './estimate.js';
import { cleanItems, SLOTS } from './puls.js';
import { createAuth } from './kit/auth.js';
import { BadRequest, bigJson, createApp, errorHandler, mountAccount, route, serveFrontend } from './kit/http.js';
import { mountLink, mountLinkAction } from './kit/links.js';
import { createLink } from './link.js';
import { createGarmin } from './garmin.js';
import { createWeeklySummary } from './summary.js';
import { createNudges, isValidPushEndpoint } from './nudges.js';
import { isRealDate } from './puls.js';

const PORT = Number(process.env.PORT || 3075);
// 0: deleted entries are never emptied out
const TRASH_DAYS = Number(process.env.TRASH_DAYS || 7);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

const store = openDatabase();
// A sync after a long time offline may carry many changes: up to 5 MB, read only after the login check
const app = createApp({ bigBodies: ['/api/sync', '/api/restore', '/api/scan-label', '/api/scan-meal'] });
const auth = createAuth({ users: store.users, cookie: 'puls_session' });
const garmin = createGarmin({ users: store.users, puls: store.puls });
const weeklySummary = createWeeklySummary({ store });
const pushNudges = createNudges(store);

// Start's card: the day and quick logging, server to server with LINK_TOKEN or the one from
// HOMESTACK_LINK_SECRET (link.js, kit/links.js). Before the login: the token is the key
// (without either, these routes answer 404).
const link = createLink({
  puls: store.puls,
  target: store.target,
  estimate: (meal) => estimateMeal(meal),
  aiOn: aiEnabled,
  garminStatus: () => garmin.status(),
  summaryFor: () => weeklySummary.forStart(),
});
const linkAs = { id: 'puls' };
mountLink(app, '/api/link/today', () => link.card(), linkAs);
mountLink(app, '/api/link/search', (req) => link.search(req.query.q), linkAs);
mountLinkAction(app, '/api/link/meal', (req) => link.logMeal(req.body), linkAs);
mountLinkAction(app, '/api/link/habit', (req) => link.tickHabit(req.body), linkAs);
mountLinkAction(app, '/api/link/weight', (req) => link.logWeight(req.body), linkAs);

// Login, logout, /api/me; everything under /api after this needs a login
mountAccount(app, { auth, users: store.users, protect: ['/api'] });

// --- keeping devices in step (see puls.js) ---

app.post('/api/sync', bigJson('5mb'), (req, res) => res.json(store.puls.sync(req.body)));

// --- meal estimates (estimate.js) ---

// { text, slot, foods? } → { kcal, protein, quality, quality_note, items }; the device writes them into
// the meal. foods: your own values for parts of it ([{ name, kcal, protein }]), which Claude keeps.
app.post('/api/estimate', route(async (req, res) => {
  const { text, slot, foods = [] } = req.body;
  if (typeof text !== 'string' || !text.trim() || text.length > 1000) throw new BadRequest('bad_text');
  if (slot !== undefined && !SLOTS.includes(slot)) throw new BadRequest('bad_slot');
  res.json(await estimateMeal({ text, slot, foods: cleanItems(foods).slice(0, 20) }));
}));

app.post('/api/scan-label', bigJson('8mb'), route(async (req, res) => {
  const { data, mediaType } = req.body;
  res.json(await scanLabel({ data, mediaType }));
}));

app.post('/api/scan-meal', bigJson('8mb'), route(async (req, res) => {
  const { data, mediaType, slot, lang } = req.body;
  if (slot !== undefined && !SLOTS.includes(slot)) throw new BadRequest('bad_slot');
  res.json(await scanMeal({ data, mediaType, slot, lang: lang === 'en' ? 'en' : 'de' }));
}));

// --- weekly AI summary (summary.js) ---

app.get('/api/summary/:week', (req, res) => {
  const week = String(req.params.week || '');
  if (!isRealDate(week)) throw new BadRequest('bad_date');
  res.json(weeklySummary.get(week) || { week, text: null });
});

app.post('/api/summary/:week', route(async (req, res) => {
  const week = String(req.params.week || '');
  if (!isRealDate(week)) throw new BadRequest('bad_date');
  res.json(await weeklySummary.generate(week, { force: Boolean(req.body?.force), lang: req.user?.lang || store.ownerLang() }));
}));

// --- settings: the food target ---

const settings = () => ({
  trashDays: TRASH_DAYS,
  ai: aiEnabled(),
  target: store.target(),
  garmin: garmin.status(),
  pushKey: pushNudges.publicKey(),
  pushDevices: store.push.count(),
  nudges: store.nudges(),
});

app.get('/api/settings', (req, res) => {
  pushNudges.setOrigin(`${req.protocol}://${req.get('host')}`);
  res.json(settings());
});

// Everything you have, as a file: meals, sports and sessions, measurements, habits, Garmin's days
// (as devices get them, without the trash), and the target
app.get('/api/export.json', (req, res) => {
  res.set('Cache-Control', 'private, no-store'); // your health data: no copy in any cache
  const items = Object.fromEntries(store.puls.kinds.map((kind) => [`${kind}s`, store.puls.live(kind)]));
  res.attachment(`puls-${new Date().toISOString().slice(0, 10)}.json`)
    .json({ app: 'puls', exportedAt: new Date().toISOString(), target: store.target(), ...items });
});

// A backup put back (db.js, restore): up to 50 MB, read only after the login check
app.post('/api/restore', bigJson('50mb'), (req, res) => res.json(store.restore(req.body)));

app.patch('/api/settings', (req, res) => {
  if (req.body.target !== undefined) store.setTarget(req.body.target);
  if (req.body.nudges !== undefined) store.setNudges(req.body.nudges);
  res.json(settings());
});

// --- Web Push nudges (nudges.js) ---

app.post('/api/push/subscribe', (req, res) => {
  const { endpoint, keys } = req.body;
  if (typeof endpoint !== 'string' || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string') throw new BadRequest('bad_push');
  if (endpoint.length > 1000 || !isValidPushEndpoint(endpoint)) throw new BadRequest('bad_push_endpoint');
  store.push.save({ endpoint, p256dh: keys.p256dh.slice(0, 200), auth: keys.auth.slice(0, 100) });
  pushNudges.setOrigin(`${req.protocol}://${req.get('host')}`);
  res.json(settings());
});

app.post('/api/push/unsubscribe', (req, res) => {
  if (typeof req.body.endpoint === 'string') store.push.remove(req.body.endpoint);
  res.json(settings());
});

app.post('/api/push/test', route(async (req, res) => {
  const delivered = await pushNudges.send({ title: pushNudges.testText(req.user?.lang), body: '', url: '/settings/nudges', tag: 'test' });
  res.json({ delivered });
}));

// --- Garmin (garmin.js): login once, then it syncs by itself ---

// { email, password } → { mfa: true } when Garmin asks for a code (then POST /api/garmin/code)
app.post('/api/garmin/login', route(async (req, res) => {
  const { mfa } = await garmin.login(req.body.email, req.body.password);
  res.json({ mfa, ...settings() });
}));

app.post('/api/garmin/code', route(async (req, res) => {
  await garmin.finishLogin(req.body.code);
  res.json(settings());
}));

app.post('/api/garmin/logout', (req, res) => {
  garmin.logout();
  res.json(settings());
});

// "Jetzt abgleichen": waits for it, so the page shows the result
app.post('/api/garmin/sync', route(async (req, res) => {
  if (!garmin.status().connected) throw new BadRequest('garmin_not_connected');
  await garmin.sync();
  res.json(settings());
}));

serveFrontend(app, distDir);
app.use(errorHandler((err, req, res) => {
  if (!(err instanceof EstimateError)) return false;
  // No key: nothing to try again. Declined or failed: the device keeps the meal and offers to retry.
  const status = { ai_off: 503, bad_text: 400, bad_image: 400, no_week_data: 400, ai_declined: 422 }[err.code] ?? 502;
  res.status(status).json({ error: err.code });
  return true;
}));

await auth.ensureAdmin();
pushNudges.setup();
garmin.start();
weeklySummary.start();
pushNudges.start();
app.listen(PORT, () => console.log(`Puls listening on :${PORT} (data in ${DATA_DIR})${aiEnabled() ? '' : ', meal estimates off (no ANTHROPIC_API_KEY or HOMESTACK_ANTHROPIC_API_KEY)'}`));

const emptyTrash = () => {
  try {
    store.puls.emptyOldTrash(TRASH_DAYS);
  } catch (err) {
    console.error('Emptying the trash:', err);
  }
};
if (TRASH_DAYS > 0) {
  emptyTrash();
  setInterval(emptyTrash, 3600_000).unref();
}
