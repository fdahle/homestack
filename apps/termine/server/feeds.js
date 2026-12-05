// Your calendars: fetching their ICS addresses, now and then again (FEED_MINUTES, 15 by
// default; FETCH_FEEDS=0: never), and the parsed copies kept in memory until a newer one comes.
// A fetch that fails keeps the last copy and notes why (feeds.error), so the calendar still shows.

import { IcsError, readCalendar } from './ics.js';

const MAX_BYTES = 15 * 1024 * 1024; // a big Outlook calendar with years of history fits
const TIMEOUT_MS = 20_000;

export class FeedError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// What you paste: webcal:// is https://; only http(s), no login in the address
export function cleanUrl(raw) {
  let text = typeof raw === 'string' ? raw.trim() : '';
  if (/^webcals?:\/\//i.test(text)) text = text.replace(/^webcals?:/i, 'https:');
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new FeedError('bad_url');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || text.length > 2000) throw new FeedError('bad_url');
  return url.href;
}

// The address as the page may see it: the host and the start of the path, never the secret part
export function shownUrl(url) {
  try {
    const u = new URL(url);
    const path = u.pathname.length > 18 ? `${u.pathname.slice(0, 16)}…` : u.pathname;
    return `${u.host}${path}`;
  } catch {
    return '';
  }
}

// → { ics, etag, lastModified } or { unchanged: true }; throws FeedError: unreachable, not_found,
// http_<status>, too_big, bad_ics (not a calendar: often a login page)
export async function fetchIcs(url, { etag, lastModified, fetch = globalThis.fetch } = {}) {
  let res;
  try {
    res = await fetch(url, {
      headers: {
        Accept: 'text/calendar, */*;q=0.5',
        'User-Agent': 'Termine (homestack calendar)',
        ...(etag && { 'If-None-Match': etag }),
        ...(lastModified && { 'If-Modified-Since': lastModified }),
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new FeedError('unreachable');
  }
  if (res.status === 304) return { unchanged: true };
  if (res.status === 404 || res.status === 410) throw new FeedError('not_found');
  if (!res.ok) throw new FeedError(`http_${res.status}`);
  if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new FeedError('too_big');
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new FeedError('too_big');
  try {
    readCalendar(text);
  } catch (err) {
    if (err instanceof IcsError) throw new FeedError('bad_ics');
    throw err;
  }
  return { ics: text, etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified') };
}

// store: openDatabase()'s feeds
export function createFeeds(store, { fetch, log = console, onChanged } = {}) {
  const parsed = new Map(); // id → { fetched_at, cal }

  // The calendar of a feed, parsed once per copy
  function calendarOf(id) {
    const copy = store.copies().find((c) => c.id === id);
    if (!copy) return null;
    const cached = parsed.get(id);
    if (cached?.fetched_at === copy.fetched_at) return cached.cal;
    try {
      const cal = readCalendar(copy.ics);
      parsed.set(id, { fetched_at: copy.fetched_at, cal });
      return cal;
    } catch {
      return null;
    }
  }

  async function refresh(id) {
    const feed = store.get(id);
    if (!feed) return null;
    try {
      const got = await fetchIcs(feed.url, { etag: feed.etag, lastModified: feed.last_modified, fetch });
      if (got.unchanged) store.unchanged(id);
      else {
        store.saveCopy(id, got);
        onChanged?.();
      }
    } catch (err) {
      if (!(err instanceof FeedError)) throw err;
      log.warn(`Calendar "${feed.name}": ${err.code}`);
      store.failed(id, err.code);
    }
    return store.get(id);
  }

  const refreshAll = async () => {
    for (const f of store.list()) await refresh(f.id);
  };

  // Every `minutes`, and once shortly after the start
  function start(minutes) {
    if (!(minutes > 0) || !Number.isFinite(minutes)) return () => {};
    const first = setTimeout(refreshAll, 5_000);
    const every = setInterval(refreshAll, minutes * 60_000);
    first.unref?.();
    every.unref?.();
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }

  const forget = (id) => parsed.delete(id);
  const forgetAll = () => parsed.clear();

  return { calendarOf, refresh, refreshAll, start, forget, forgetAll };
}
