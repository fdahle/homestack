import express from 'express';
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as store from './db.js';
import { createAuth } from './kit/auth.js';
import { bigJson, createApp, errorHandler, mountAccount, route, serveFrontend, servePrivateFiles, toId as id } from './kit/http.js';
import { BadRequest, cleanGameInput, datesForStatusChange, datesInOrder, DONE_STATUSES, STATUSES } from './games.js';
import { fetchImage, gameDetails, gameDetailsMany, IGDB_ENABLED, IgdbError, isImageId, search } from './igdb.js';
import { STEAM_ENABLED, STEAM_SYNC_HOURS } from './steam.js';
import { importSteam, lastSteamSync, steamSyncRunning, syncSteam } from './steamsync.js';
import { mountLinkApi } from './link.js';
import { askLink, linkTarget } from './kit/links.js';

const PORT = Number(process.env.PORT || 3069);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

// A backup to put back may be big: up to 50 MB, read only after the login check
const app = createApp({ bigBodies: ['/api/restore'] });
const auth = createAuth({ users: store.users, cookie: 'checkpoint_session' });

// Start asks for what you're playing and searches the games, Calendar for the wishlist's release
// days (link.js); before the login, the token is the key
mountLinkApi(app, { games: store.playingNow, search: store.searchGames, calendar: store.wishlistReleases });

// Login, logout, /api/me; everything under /api and /covers after this needs a login
mountAccount(app, { auth, users: store.users, protect: ['/api', '/covers'] });

const steamSummary = () => ({ configured: STEAM_ENABLED, igdb: IGDB_ENABLED, syncHours: STEAM_SYNC_HOURS, last: lastSteamSync(), running: steamSyncRunning(), waiting: store.steamWaitingCount() });

app.get('/api/settings', (req, res) => res.json({ igdb: IGDB_ENABLED, statuses: STATUSES, steam: steamSummary(), people: peopleApp.enabled }));

// --- people from Contacts, for "played with" and "recommended by" (CONTACTS_URL, CONTACTS_LINK_TOKEN) ---

// → { people: [{ id, name, nickname, archived }] }, or { people: null } when Contacts isn't set
// up. Kept for a few minutes; when Contacts can't be reached, the last list (stale: true).
const peopleApp = linkTarget('CONTACTS', 'Contacts');
let people = null;
let peopleAt = 0;
app.get('/api/people', route(async (req, res) => {
  if (!peopleApp.enabled) return res.json({ people: null });
  if (!people || Date.now() - peopleAt > 5 * 60_000) {
    try {
      const data = await askLink(peopleApp, '/api/link/people');
      people = (Array.isArray(data.people) ? data.people : []).map((p) => ({ id: p.id, name: p.name, nickname: p.nickname || null, archived: Boolean(p.archived) }));
      peopleAt = Date.now();
    } catch (err) {
      console.warn(`Contacts: ${err.message}`);
      if (!people) return res.status(502).json({ error: 'link_failed' });
      return res.json({ people, stale: true });
    }
  }
  res.json({ people });
}));

// --- covers ---

async function saveCover(gameId, buffer) {
  const file = `${gameId}-${randomBytes(6).toString('hex')}.jpg`;
  await writeFile(join(store.COVER_DIR, file), buffer);
  return file;
}

async function removeCover(file) {
  if (file) await unlink(join(store.COVER_DIR, file)).catch(() => {});
}

// Downloads the IGDB cover of a game, unless it has your own photo
async function fetchIgdbCover(gameId) {
  const game = store.getGame(gameId);
  if (!game?.igdb_cover_id || game.cover_source === 'photo') return;
  let file;
  try {
    file = await saveCover(gameId, await fetchImage(game.igdb_cover_id));
  } catch (err) {
    console.warn(`Cover for game ${gameId}: ${err.message}`);
    return;
  }
  // Asked again after the download: a photo taken, the game deleted or a newer cover meanwhile wins
  const current = store.getGame(gameId);
  if (!current || current.cover_source === 'photo' || current.igdb_cover_id !== game.igdb_cover_id) return removeCover(file);
  store.updateGame(gameId, { cover_file: file, cover_source: 'igdb' }, { touch: false });
  await removeCover(current.cover_file);
}

// --- IGDB search ---

app.get('/api/igdb/search', route(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const hits = await search(q);
  const ids = store.idsByIgdbId(hits.map((h) => h.igdbId));
  res.json(hits.map((h) => ({ ...h, gameId: ids.get(h.igdbId) ?? null })));
}));

// Small covers for the search results, through the server so the browser only talks to Checkpoint
app.get('/api/igdb/thumb/:imageId', route(async (req, res) => {
  if (!isImageId(req.params.imageId)) return res.status(404).end();
  try {
    const image = await fetchImage(req.params.imageId, 'cover_small_2x');
    res.type('image/jpeg').set('Cache-Control', 'private, max-age=604800').send(image);
  } catch {
    res.status(404).end();
  }
}));

// --- games ---

// runs: the earlier playthroughs that ended, for the stats
app.get('/api/games', (req, res) => res.json({ games: store.listGames(), runs: store.endedPlaythroughs(), platforms: store.usedPlatforms(), today: store.localDate() }));

app.get('/api/games/:id', (req, res) => {
  const game = store.getGame(id(req.params.id));
  if (!game) return res.status(404).json({ error: 'not_found' });
  res.json({ game, platforms: store.usedPlatforms(), playthroughs: store.listPlaythroughs(game.id), related: store.relatedGames(game) });
});

// From IGDB: { igdbId, status }. By hand: { name, status, … } (see cleanGameInput).
app.post('/api/games', route(async (req, res) => {
  const status = STATUSES.includes(req.body.status) ? req.body.status : 'backlog';
  if (req.body.igdbId !== undefined) {
    const existing = store.gameByIgdbId(Number(req.body.igdbId));
    if (existing) return res.status(409).json({ error: 'already_added', id: existing });
    const details = await gameDetails(req.body.igdbId);
    let gameId;
    try {
      gameId = store.insertGame({ ...details, status });
    } catch (err) {
      // Added twice at once (a double tap): the other request was first
      const added = store.isUniqueError(err) && store.gameByIgdbId(details.igdb_id);
      if (added) return res.status(409).json({ error: 'already_added', id: added });
      throw err;
    }
    await fetchIgdbCover(gameId);
    return res.status(201).json({ id: gameId });
  }
  const fields = cleanGameInput({ ...req.body, status }, { manual: true });
  if (!fields.name) throw new BadRequest('name_required');
  if (!datesInOrder(fields.started_on, fields.finished_on)) throw new BadRequest('finished_before_started');
  try {
    res.status(201).json({ id: store.insertGame(fields) });
  } catch (err) {
    if (store.isUniqueError(err)) return res.status(409).json({ error: 'steam_appid_taken' });
    throw err;
  }
}));

app.patch('/api/games/:id', (req, res) => {
  const game = store.getGame(id(req.params.id));
  if (!game) return res.status(404).json({ error: 'not_found' });
  const fields = cleanGameInput(req.body, { manual: !game.igdb_id });
  const changes = { ...datesForStatusChange(game, fields.status, store.localDate()), ...fields };
  const started = changes.started_on !== undefined ? changes.started_on : game.started_on;
  const finished = changes.finished_on !== undefined ? changes.finished_on : game.finished_on;
  if (!datesInOrder(started, finished)) throw new BadRequest('finished_before_started');
  if (changes.steam_appid !== undefined && changes.steam_appid !== game.steam_appid) {
    if (changes.steam_appid === null) {
      Object.assign(changes, { steam_minutes: null, steam_deck_minutes: null, steam_last_played: null });
    } else {
      const [sg] = store.steamGames([changes.steam_appid]);
      if (sg) Object.assign(changes, { steam_minutes: sg.minutes, steam_deck_minutes: sg.deck_minutes, steam_last_played: sg.last_played });
    }
  }
  try {
    store.updateGame(game.id, changes);
  } catch (err) {
    if (store.isUniqueError(err)) return res.status(409).json({ error: 'steam_appid_taken' });
    throw err;
  }
  res.json({ game: store.getGame(game.id) });
});

// Playing a game you're done with again: the run so far becomes an earlier playthrough
app.post('/api/games/:id/replay', (req, res) => {
  const game = store.getGame(id(req.params.id));
  if (!game) return res.status(404).json({ error: 'not_found' });
  if (!DONE_STATUSES.includes(game.status)) throw new BadRequest('not_done');
  res.json(store.startReplay(game.id, store.localDate()));
});

app.delete('/api/games/:id/playthroughs/:playthroughId', (req, res) => {
  const game = store.getGame(id(req.params.id));
  if (!game) return res.status(404).json({ error: 'not_found' });
  if (!store.deletePlaythrough(game.id, id(req.params.playthroughId))) return res.status(404).json({ error: 'not_found' });
  res.json({ playthroughs: store.listPlaythroughs(game.id) });
});

app.delete('/api/games/:id', route(async (req, res) => {
  const game = store.getGame(id(req.params.id));
  if (!game) return res.status(404).json({ error: 'not_found' });
  store.deleteGame(game.id);
  // A Steam game you deleted here doesn't wait to be brought in again (the Steam page can show it)
  if (game.steam_appid) store.setSteamHidden(game.steam_appid, true);
  await removeCover(game.cover_file);
  res.json({ ok: true });
}));

// --- Steam ---

// The library's games that aren't in Checkpoint, hidden ones included (the page can show them)
app.get('/api/steam', (req, res) => res.json({ ...steamSummary(), games: store.steamWaiting() }));

app.post('/api/steam/sync', route(async (req, res) => {
  if (!STEAM_ENABLED) return res.status(400).json({ error: 'steam_not_configured' });
  await syncSteam();
  res.json({ ...steamSummary(), games: store.steamWaiting() });
}));

// { appids: [...], status?: 'auto' | status } → brought into Checkpoint; their covers follow in the background
app.post('/api/steam/import', route(async (req, res) => {
  const appids = Array.isArray(req.body.appids) ? [...new Set(req.body.appids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
  if (!appids.length || appids.length > 5000) throw new BadRequest('bad_appids');
  const status = req.body.status ?? 'auto';
  if (status !== 'auto' && !STATUSES.includes(status)) throw new BadRequest('bad_status');
  const { added, linked } = await importSteam(appids, { status });
  res.json({ added: added.length, linked, ...steamSummary(), games: store.steamWaiting() });
  (async () => {
    for (const gameId of added) await fetchIgdbCover(gameId);
  })().catch((err) => console.warn(`Steam covers: ${err.message}`));
}));

// { hidden: true/false }: a Steam game you don't want in Checkpoint, or back on the list
app.patch('/api/steam/:appid', (req, res) => {
  if (!store.setSteamHidden(id(req.params.appid), req.body.hidden === true)) return res.status(404).json({ error: 'not_found' });
  res.json({ ok: true });
});

// Fetches the game's IGDB data again (new platforms, time to beat, cover). Your own entries stay.
app.post('/api/games/:id/refresh', route(async (req, res) => {
  const game = store.getGame(id(req.params.id));
  if (!game) return res.status(404).json({ error: 'not_found' });
  if (!game.igdb_id) return res.status(400).json({ error: 'not_from_igdb' });
  const details = await gameDetails(game.igdb_id);
  // Your own time to beat stays, and so does one IGDB no longer has
  if (game.hours_main_own || (details.hours_main == null && game.hours_main != null)) delete details.hours_main;
  const coverChanged = details.igdb_cover_id !== game.igdb_cover_id || !game.cover_file;
  store.updateGame(game.id, details, { touch: false });
  if (coverChanged) await fetchIgdbCover(game.id);
  res.json({ game: store.getGame(game.id) });
}));

// Your own cover photo (a JPEG made small in the browser). It is never replaced by IGDB's.
app.put('/api/games/:id/cover', express.raw({ type: 'image/jpeg', limit: '5mb' }), route(async (req, res) => {
  const game = store.getGame(id(req.params.id));
  if (!game) return res.status(404).json({ error: 'not_found' });
  if (!Buffer.isBuffer(req.body) || req.body.length < 100 || req.body[0] !== 0xff || req.body[1] !== 0xd8) return res.status(400).json({ error: 'bad_image' });
  const file = await saveCover(game.id, req.body);
  // Asked again after writing: the cover may have changed (or the game gone) meanwhile
  const current = store.getGame(game.id);
  if (!current) {
    await removeCover(file);
    return res.status(404).json({ error: 'not_found' });
  }
  store.updateGame(game.id, { cover_file: file, cover_source: 'photo' });
  await removeCover(current.cover_file);
  res.json({ game: store.getGame(game.id) });
}));

// Removes your photo; a game from IGDB gets IGDB's cover back
app.delete('/api/games/:id/cover', route(async (req, res) => {
  const game = store.getGame(id(req.params.id));
  if (!game) return res.status(404).json({ error: 'not_found' });
  store.updateGame(game.id, { cover_file: null, cover_source: null });
  await removeCover(game.cover_file);
  await fetchIgdbCover(game.id);
  res.json({ game: store.getGame(game.id) });
}));

app.get('/api/export.json', (req, res) => {
  res.set('Cache-Control', 'private, no-store'); // everything you have: no copy in any cache
  res.attachment(`checkpoint-${store.localDate()}.json`)
    .json({ app: 'checkpoint', exportedAt: store.now(), ...store.exportAll() });
});

// A backup put back (db.js, restoreGames). Games from IGDB that came back without a cover get
// theirs again in the background, one after the other.
app.post('/api/restore', bigJson('50mb'), route(async (req, res) => {
  const { games, removedCovers, withoutCover } = store.restoreGames(req.body, STATUSES);
  await Promise.all(removedCovers.map(removeCover));
  res.json({ games });
  if (!IGDB_ENABLED) return;
  (async () => {
    for (const gameId of withoutCover) {
      const game = store.getGame(gameId);
      if (!game?.igdb_id || game.cover_file) continue;
      try {
        const { igdb_cover_id } = await gameDetails(game.igdb_id);
        store.updateGame(gameId, { igdb_cover_id }, { touch: false });
        await fetchIgdbCover(gameId);
      } catch (err) {
        console.warn(`Cover for game ${gameId} after a restore: ${err.message}`);
      }
    }
  })();
}));

// --- release radar ---

// Once a day, the release days of wishlist games that aren't out yet (or only just) are asked
// again: IGDB fills them in and moves them as the day comes closer. Not a change of yours.
async function recheckWishlist() {
  const games = store.wishlistToRecheck();
  if (!games.length) return;
  try {
    const details = await gameDetailsMany(games.map((g) => g.igdb_id));
    for (const g of games) {
      const d = details.get(g.igdb_id);
      if (d && d.release_date && d.release_date !== g.release_date) store.updateGame(g.id, { release_date: d.release_date, platforms: d.platforms }, { touch: false });
    }
  } catch (err) {
    console.warn(`Wishlist release days: ${err.message}`);
  }
}

// --- static files ---

servePrivateFiles(app, '/covers', store.COVER_DIR);
serveFrontend(app, distDir);

app.use(errorHandler((err, req, res) => {
  if (err instanceof IgdbError) {
    if (err.code === 'not_found') res.status(404).json({ error: 'not_found' });
    else {
      console.warn(`IGDB: ${err.message}`);
      res.status(503).json({ error: err.code });
    }
    return true;
  }
  // fetch() failing outright (no network, timeout)
  if (err.name === 'TimeoutError' || err.cause?.code) {
    console.warn(`IGDB unreachable: ${err.message}`);
    res.status(503).json({ error: 'igdb_failed' });
    return true;
  }
  return false;
}));

await auth.ensureAdmin();
if (!IGDB_ENABLED) console.warn('IGDB_CLIENT_ID/IGDB_CLIENT_SECRET not set: no game search, only games entered by hand.');
app.listen(PORT, () => console.log(`Checkpoint listening on :${PORT}`));

if (IGDB_ENABLED) {
  setTimeout(recheckWishlist, 60_000).unref();
  setInterval(recheckWishlist, 24 * 3_600_000).unref();
}

// Steam: at the start, then every STEAM_SYNC_HOURS (0: only from the Steam page)
if (STEAM_ENABLED) {
  syncSteam();
  if (STEAM_SYNC_HOURS > 0) setInterval(syncSteam, STEAM_SYNC_HOURS * 3_600_000).unref();
}
