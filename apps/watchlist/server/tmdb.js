// Client for TMDB's API v3 (https://developer.themoviedb.org). It takes either the
// "API Read Access Token" (TMDB_TOKEN, sent as a Bearer token) or the older v3 key
// (TMDB_API_KEY, sent as ?api_key=). TMDB allows about 40 requests a second; Watchlist
// stays far below that, one request at a time, at least 150 ms apart.

import { collectionOf, countriesOf, episodesFromSeason, fromTmdbMovie, fromTmdbTv, imageType, providersFor, searchHit, withEnglishOverviews } from './titles.js';

const TOKEN = process.env.TMDB_TOKEN || '';
const API_KEY = process.env.TMDB_API_KEY || '';
const API = 'https://api.themoviedb.org/3';
const IMAGES = 'https://image.tmdb.org/t/p';
const SPACING_MS = 150;

export const TMDB_ENABLED = Boolean(TOKEN || API_KEY);
export const LANGUAGE = process.env.TMDB_LANGUAGE || 'de-DE';
// The country whose streaming offers are fetched: chosen in the settings, WATCH_REGION until then
export const DEFAULT_REGION = (process.env.WATCH_REGION || 'DE').toUpperCase();
let region = DEFAULT_REGION;
export const getRegion = () => region;
export const setRegion = (code) => (region = code);

export class TmdbError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

// Requests wait for each other
let chain = Promise.resolve();
let lastRequestAt = 0;

function queued(fn) {
  const run = chain.then(async () => {
    const wait = lastRequestAt + SPACING_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastRequestAt = Date.now();
    return fn();
  });
  chain = run.catch(() => {});
  return run;
}

async function get(path, params = {}) {
  if (!TMDB_ENABLED) throw new TmdbError('tmdb_not_configured');
  const url = new URL(API + path);
  url.searchParams.set('language', LANGUAGE);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers = { Accept: 'application/json' };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  else url.searchParams.set('api_key', API_KEY);
  const res = await queued(() => fetch(url, { headers, signal: AbortSignal.timeout(20_000) }));
  if (res.ok) return res.json();
  await res.body?.cancel();
  if (res.status === 401) throw new TmdbError('tmdb_login_failed', 'TMDB rejects the token or key');
  if (res.status === 404) throw new TmdbError('not_found');
  if (res.status === 429) throw new TmdbError('tmdb_busy');
  console.warn(`TMDB ${path} answered ${res.status}`);
  throw new TmdbError('tmdb_failed');
}

const tmdbId = (id) => {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new TmdbError('not_found');
  return n;
};

// mode: 'films' or 'series'
export async function search(mode, q) {
  const data = await get(mode === 'series' ? '/search/tv' : '/search/movie', { query: q.slice(0, 100), include_adult: 'false', page: '1' });
  return (data.results || []).slice(0, 20).map(searchHit);
}

// Everything Watchlist keeps about a film, ready for the database
export async function movieDetails(id) {
  const d = await get(`/movie/${tmdbId(id)}`, { append_to_response: 'credits,translations,watch/providers' });
  return fromTmdbMovie(d, region);
}

// A series and all its episodes. Seasons come appended to the show (up to 20 per
// request), so even a long show takes only two or three requests. specials: the specials
// (season 0) too, when TMDB has any.
export async function tvDetails(id, { specials = false } = {}) {
  const n = tmdbId(id);
  const d = await get(`/tv/${n}`, { append_to_response: 'credits,translations,watch/providers' });
  const series = fromTmdbTv(d, region);
  const extra = specials && (d.seasons || []).some((s) => s.season_number === 0) ? [0] : [];
  return { series, episodes: await seasonEpisodes(n, [...extra, ...series.seasons.map((s) => s.number)]) };
}

// The episodes of these seasons, 20 seasons per request. Episode descriptions are often
// not translated; then the same seasons are asked for in English once more. If that
// fails, those episodes just have no description.
export async function seasonEpisodes(id, numbers) {
  const n = tmdbId(id);
  const fetchChunk = async (chunk, params = {}) => {
    const data = await get(`/tv/${n}`, { append_to_response: chunk.map((s) => `season/${s}`).join(','), ...params });
    return chunk.flatMap((s) => episodesFromSeason(data[`season/${s}`]));
  };
  const episodes = [];
  for (let i = 0; i < numbers.length; i += 20) {
    const chunk = numbers.slice(i, i + 20);
    let found = await fetchChunk(chunk);
    if (!LANGUAGE.startsWith('en') && found.some((e) => !e.overview)) {
      try {
        found = withEnglishOverviews(found, await fetchChunk(chunk, { language: 'en-US' }));
      } catch (err) {
        console.warn(`TMDB's English episode descriptions of show ${n}: ${err.message}`);
      }
    }
    episodes.push(...found);
  }
  return episodes;
}

// Just the collection a film belongs to (for films added before Watchlist kept that)
export async function movieCollection(id) {
  return collectionOf(await get(`/movie/${tmdbId(id)}`));
}

// A title from another app's export, found on TMDB: by its IMDb id ('tt0133093') → { mode, tmdbId },
// or by its title and year → the film's TMDB id. null when TMDB knows nothing that fits.
export async function findByImdb(imdbId) {
  if (!/^ttd{1,10}$/.test(String(imdbId))) return null;
  const data = await get(`/find/${imdbId}`, { external_source: 'imdb_id' });
  if (data.movie_results?.[0]?.id) return { mode: 'films', tmdbId: data.movie_results[0].id };
  if (data.tv_results?.[0]?.id) return { mode: 'series', tmdbId: data.tv_results[0].id };
  return null;
}
export async function findFilm(title, year) {
  const q = String(title || '').trim().slice(0, 100);
  if (!q) return null;
  const data = await get('/search/movie', { query: q, include_adult: 'false', page: '1', ...(year ? { year: String(year) } : {}) });
  return data.results?.[0]?.id ?? null;
}

// Just where a title comes from (for titles added before Watchlist kept that)
export async function countries(mode, id) {
  return countriesOf(await get(`/${mode === 'series' ? 'tv' : 'movie'}/${tmdbId(id)}`));
}

// Just the streaming offers (they change more often than the rest)
export async function watchProviders(mode, id) {
  const data = await get(`/${mode === 'series' ? 'tv' : 'movie'}/${tmdbId(id)}/watch/providers`);
  return providersFor(data, region);
}

// The countries TMDB has streaming offers for (codes), asked for once
let regionsRequest = null;
export function watchRegions() {
  regionsRequest ??= get('/watch/providers/regions')
    .then((data) => [...new Set((data.results || []).map((r) => String(r.iso_3166_1 || '').toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))])
    .catch((err) => {
      regionsRequest = null;
      throw err;
    });
  return regionsRequest;
}

// Pictures are public on TMDB's image server. Sizes used here: w92 (search, logos), w185, w500 (posters).
export const IMAGE_SIZES = ['w45', 'w92', 'w154', 'w185', 'w342', 'w500'];
// No .svg: served from Watchlist's own address, an SVG could run script there.
// (The streaming logos Watchlist shows are .jpg/.png.)
const IMAGE_PATH = /^\/[A-Za-z0-9_-]{1,80}\.(jpg|png)$/;
export const isImagePath = (path) => IMAGE_PATH.test(String(path || ''));

// At most this much is read of an image, and redirects are followed only to TMDB's own hosts
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_HOST = /(^|\.)tmdb\.org$/;

export async function fetchImage(path, size = 'w500', { fetch = globalThis.fetch } = {}) {
  if (!isImagePath(path) || !IMAGE_SIZES.includes(size)) throw new TmdbError('not_found');
  let url = `${IMAGES}/${size}${path}`;
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      const next = new URL(location, url);
      if (next.protocol !== 'https:' || next.port || !IMAGE_HOST.test(next.hostname)) throw new TmdbError('tmdb_failed', `TMDB image redirects to ${next.host}`);
      url = next.href;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new TmdbError(res.status === 404 ? 'not_found' : 'tmdb_failed', `TMDB image answered ${res.status}`);
    }
    // The type comes from the bytes, never from the image server's header
    const data = await readCapped(res, MAX_IMAGE_BYTES);
    const type = imageType(data);
    if (!type) throw new TmdbError('tmdb_failed', 'TMDB image is not a JPEG, PNG or WebP');
    return { type, data };
  }
  throw new TmdbError('tmdb_failed', 'TMDB image: too many redirects');
}

async function readCapped(res, max) {
  if (Number(res.headers.get('content-length')) > max) {
    await res.body?.cancel();
    throw new TmdbError('tmdb_failed', 'TMDB image is too large');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > max) throw new TmdbError('tmdb_failed', 'TMDB image is too large'); // leaving the loop cancels the stream
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
