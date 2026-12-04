import { ref } from 'vue';
import { compareText, formatNumber, rememberedRef } from './kit/util.js';
import { t } from './i18n.js';

export * from './kit/util.js';

// --- statuses ---

export const STATUSES = ['playing', 'finished', 'completed', 'dropped', 'backlog', 'wishlist'];
export const STATUS_ICONS = { wishlist: 'heart', backlog: 'stack', playing: 'gamepad', finished: 'flag', completed: 'trophy', dropped: 'stop' };
// What you were or are doing with a game (not just wishing for or stacking it)
export const PLAYED = ['playing', 'finished', 'completed', 'dropped'];
export const BEATEN = ['finished', 'completed'];
// Done with it, one way or another: a game you can play again
export const DONE_STATUSES = ['finished', 'completed', 'dropped'];
// Beaten: anything else is faded in the library
export const isDone = (game) => BEATEN.includes(game.status);
// What the library shows faded (settings, this device): 'off' or 'undone'
export const FADES = ['off', 'undone'];
export const fade = rememberedRef('checkpoint.fade', 'off', { allowed: FADES });

export const formatHours = (h) => (h == null ? '' : t('hours', { n: formatNumber(h, 1) }));

// The play time that counts, in minutes: yours when you entered it, else Steam's
export const playMinutes = (g) => g?.manual_minutes ?? g?.steam_minutes ?? null;
// Minutes as hours: to a tenth below 10 hours, whole ones above
export const formatMinutes = (m) => (m == null ? '' : t('hours', { n: formatNumber(m / 60, m < 600 ? 1 : 0) }));

// --- covers ---

export const coverUrl = (game) => (game?.cover_file ? `/covers/${game.cover_file}` : null);
// Game covers are 3:4
export const COVER_SIZE = { width: 600, height: 800 };

// --- lists ---

export const byName = (a, b) => compareText(a.name, b.name);

// A game's platforms to filter by: where you played it or have it, else where it came out
export function gamePlatforms(g) {
  const mine = [...new Set([...(g.played_on || []), ...(g.owned_on || [])])];
  return mine.length ? mine : g.platforms || [];
}

// --- search ---

// Lower case, without accents and umlauts (Müller → muller, ß → ss), for matching
export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/ß/g, 'ss');

// --- DLC ---

// A DLC whose game is in the list sits with that game: igdb id → number of DLC with it
export function dlcByParent(games) {
  const ids = new Set(games.map((g) => g.igdb_id).filter(Boolean));
  const out = new Map();
  for (const g of games) if (g.parent_igdb_id && ids.has(g.parent_igdb_id)) out.set(g.parent_igdb_id, (out.get(g.parent_igdb_id) || 0) + 1);
  return out;
}

// The last change made on a game's page: { id, game } or { id, deleted: true }.
// The library beside it watches this instead of loading everything again.
export const gameChange = ref(null);
