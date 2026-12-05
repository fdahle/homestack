// Checking what the app sends, and turning IGDB's answers into games.
// No database and no network here, so it can be tested on its own.

import { BadRequest } from './kit/errors.js';

export { BadRequest };

export const STATUSES = ['wishlist', 'backlog', 'playing', 'finished', 'completed', 'dropped'];
// Statuses that mean you are done with the game, so it gets a finish date
export const DONE_STATUSES = ['finished', 'completed', 'dropped'];

// 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD', as precise as you remember it
export function isPartialDate(v) {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(String(v));
  if (!m) return false;
  const [, y, mo, d] = m.map(Number);
  if (y < 1950 || y > 2100) return false;
  if (m[2] && (mo < 1 || mo > 12)) return false;
  if (m[3] && (d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate())) return false;
  return true;
}

// Optional text: trimmed, cut to max, '' → null. undefined stays undefined (= not changed).
const text = (v, max) => (v === undefined ? undefined : String(v ?? '').trim().slice(0, max) || null);

function partialDate(v, code) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (!isPartialDate(v)) throw new BadRequest(code);
  return String(v);
}

function nameList(v, code) {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) throw new BadRequest(code);
  return [...new Set(v.map((s) => String(s ?? '').trim().slice(0, 80)).filter(Boolean))].slice(0, 30);
}

// Your own play time, in whole minutes (0 to about 11 years)
function cleanMinutes(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = typeof v === 'string' ? Number(v.trim()) : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 6_000_000) throw new BadRequest('bad_minutes');
  return Math.round(n);
}

// Your own time to beat, in hours to a tenth ("12,5" works too)
function cleanHours(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = typeof v === 'string' ? Number(v.trim().replace(',', '.')) : Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 10_000) throw new BadRequest('bad_hours');
  return Math.round(n * 10) / 10;
}

// The Steam game to link: its app id, or its store address
function cleanSteamAppid(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const s = String(v).trim();
  const m = /^https?:\/\/store\.steampowered\.com\/app\/(\d+)/i.exec(s);
  const n = Number(m ? m[1] : s);
  if (!Number.isInteger(n) || n <= 0 || n > 2 ** 31) throw new BadRequest('bad_steam_appid');
  return n;
}

// Contacts from Contacts: [{ id, name }], at most 20; the name is kept so it shows without Contacts
function cleanPeople(v) {
  if (v === undefined) return undefined;
  if (v === null) return [];
  if (!Array.isArray(v) || v.length > 20) throw new BadRequest('bad_people');
  const seen = new Set();
  return v.flatMap((p) => {
    if (!p || typeof p !== 'object' || !Number.isInteger(p.id) || p.id < 1) throw new BadRequest('bad_people');
    if (seen.has(p.id)) return [];
    seen.add(p.id);
    return [{ id: p.id, name: String(p.name ?? '').trim().slice(0, 200) }];
  });
}

// A list of platforms (a single name still works, as a list of one)
const platformList = (v, code) => nameList(v === null || v === '' ? [] : typeof v === 'string' ? [v] : v, code).map((s) => s.slice(0, 60)).slice(0, 10);

// What you can change about a game. `manual` also allows the catalog fields
// (for games entered by hand, which IGDB doesn't fill in).
export function cleanGameInput(body, { manual = false } = {}) {
  const out = {};
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) throw new BadRequest('bad_status');
    out.status = body.status;
  }
  if (body.rating !== undefined) {
    const r = body.rating === null || body.rating === '' ? null : Number(body.rating);
    if (r !== null && !(Number.isInteger(r) && r >= 1 && r <= 10)) throw new BadRequest('bad_rating');
    out.rating = r;
  }
  // Where you played it, and where you have it (or want it) while you haven't played it yet
  if (body.playedOn !== undefined) out.played_on = platformList(body.playedOn, 'bad_played_on');
  if (body.ownedOn !== undefined) out.owned_on = platformList(body.ownedOn, 'bad_owned_on');
  out.started_on = partialDate(body.startedOn, 'bad_date');
  out.finished_on = partialDate(body.finishedOn, 'bad_date');
  out.notes = text(body.notes, 20_000);
  out.manual_minutes = cleanMinutes(body.manualMinutes);
  // Your own time to beat stays when IGDB's is loaded again; empty goes back to IGDB's
  out.hours_main = cleanHours(body.hoursMain);
  if (out.hours_main !== undefined) out.hours_main_own = out.hours_main === null ? 0 : 1;
  out.steam_appid = cleanSteamAppid(body.steamAppid);
  out.played_with = cleanPeople(body.playedWith);
  out.recommended_by = cleanPeople(body.recommendedBy);

  if (manual) {
    if (body.name !== undefined) {
      out.name = text(body.name, 200);
      if (!out.name) throw new BadRequest('name_required');
    }
    out.release_date = partialDate(body.releaseDate, 'bad_date');
    out.developer = text(body.developer, 200);
    out.franchise = text(body.franchise, 200);
    out.summary = text(body.summary, 5000);
    out.platforms = nameList(body.platforms, 'bad_platforms');
    out.genres = nameList(body.genres, 'bad_genres');
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

// Partial dates compared as far as both go: '2020' and '2020-05-03' are in order either way
export function datesInOrder(started, finished) {
  if (!started || !finished) return true;
  const n = Math.min(started.length, finished.length);
  return finished.slice(0, n) >= started.slice(0, n);
}

// Dates filled in for you when the status changes in the app (not when a game is
// added: a game added as "finished" may have been finished years ago). A game you start
// playing is played where you have it, unless you said otherwise.
export function datesForStatusChange(game, newStatus, today) {
  const out = {};
  if (!newStatus || newStatus === game.status) return out;
  if (newStatus === 'playing' && !game.started_on) out.started_on = today;
  if (DONE_STATUSES.includes(newStatus) && !game.finished_on && game.status === 'playing') out.finished_on = today;
  if (!['wishlist', 'backlog'].includes(newStatus) && !game.played_on?.length && game.owned_on?.length) out.played_on = game.owned_on;
  return out;
}

// --- IGDB ---

// IGDB's page for a game. It ends up as a link in the browser, so it is kept only when it
// goes to igdb.com over https (never javascript: or some other site).
export function igdbLink(v) {
  try {
    const url = new URL(String(v || ''));
    const igdb = url.hostname === 'igdb.com' || url.hostname.endsWith('.igdb.com');
    return url.protocol === 'https:' && igdb ? url.href : null;
  } catch {
    return null;
  }
}

const isoDay = (unixSeconds) => (Number.isFinite(unixSeconds) ? new Date(unixSeconds * 1000).toISOString().slice(0, 10) : null);
// Short platform names: "PS5", "Switch", "PC" rather than "PlayStation 5", "PC (Microsoft Windows)"
export const platformName = (p) => (p?.abbreviation || p?.name || '').trim();
const names = (list, pick = (x) => x?.name) => [...new Set((list || []).map(pick).map((s) => String(s || '').trim()).filter(Boolean))];
// Seconds → hours, to the half hour
const hours = (seconds) => (seconds > 0 ? Math.max(0.5, Math.round(seconds / 1800) / 2) : null);

// A search hit, for the list on the add page
export function searchHit(g) {
  return {
    igdbId: g.id,
    name: g.name,
    year: g.first_release_date ? Number(isoDay(g.first_release_date).slice(0, 4)) : null,
    platforms: names(g.platforms, platformName),
    coverId: g.cover?.image_id || null,
    type: g.game_type?.type || null,
  };
}

// A game from IGDB's /games (with the fields igdb.js asks for) and its time to beat → database fields
export function fromIgdb(g, timeToBeat = null) {
  const developers = names((g.involved_companies || []).filter((c) => c.developer), (c) => c.company?.name);
  return {
    igdb_id: g.id,
    name: String(g.name || '').trim() || `IGDB ${g.id}`,
    slug: g.slug || null,
    igdb_url: igdbLink(g.url),
    summary: g.summary || null,
    release_date: isoDay(g.first_release_date),
    platforms: names(g.platforms, platformName),
    genres: names(g.genres),
    developer: developers.slice(0, 2).join(', ') || null,
    franchise: g.franchises?.[0]?.name || g.collections?.[0]?.name || null,
    hours_main: hours(timeToBeat?.normally ?? timeToBeat?.hastily),
    hours_complete: hours(timeToBeat?.completely),
    igdb_cover_id: g.cover?.image_id || null,
    ...igdbKind(g),
  };
}

// What kind of game it is ('DLC', 'Expansion', …; null for a main game) and, for one that
// belongs to another (a DLC, an expansion, an episode), the IGDB id of that game
export function igdbKind(g) {
  const type = String(g.game_type?.type || '').trim();
  const game_type = type && !/^main game$/i.test(type) ? type.slice(0, 40) : null;
  const parent = typeof g.parent_game === 'object' ? g.parent_game?.id : g.parent_game;
  return { game_type, parent_igdb_id: game_type && Number.isInteger(parent) && parent > 0 ? parent : null };
}
