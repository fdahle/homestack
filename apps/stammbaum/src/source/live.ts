import type { Edit } from '../parser/write';
import type { FamilyPayload, HistoryEntry, HistoryVersion, PeopleLinks, ShareInfo, ShareOptions } from '../../server/api';
import { PhotosFull, SaveConflict, UnsupportedImage, type FamilySource, type Saved } from './types';

/** Relative to the page, so the app also works below a sub-path. */
const url = (path: string) => new URL(path, document.baseURI).toString();

let etag: string | null = null;

/**
 * Behind Authelia, an expired login answers with a redirect to the login portal,
 * which fetch cannot follow (another origin). The api itself never redirects, so
 * a redirect means exactly that: reloading lets the proxy send the whole page to
 * the portal, which comes back here after the login. At most once a minute, so a
 * broken setup cannot reload for ever (as the kit's api.js does it).
 */
async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(url(path), { ...init, redirect: 'manual' });
  if (response.type !== 'opaqueredirect') return response;
  try {
    const last = Number(sessionStorage.getItem('proxyLoginReload') || 0);
    if (Date.now() - last >= 60_000) {
      sessionStorage.setItem('proxyLoginReload', String(Date.now()));
      window.location.reload();
    }
  } catch {
    // No sessionStorage: reload anyway.
    window.location.reload();
  }
  throw new Error(`${path}: login expired`);
}

function toSource(payload: FamilyPayload): FamilySource {
  return {
    markdown: payload.markdown,
    photos: new Map(payload.photos.map((name) => [name.toLowerCase(), url(`photos/${encodeURIComponent(name)}`)])),
    thumbs: new Map(payload.thumbs.map((name) => [name.toLowerCase(), url(`thumbs/${encodeURIComponent(name)}`)])),
    version: payload.version,
    stamp: payload.updated ? { updated: payload.updated } : {},
    editable: payload.editable,
    viewer: payload.share?.viewer,
  };
}

/** How long the family may take to arrive before the app says it did not. */
const LOAD_TIMEOUT_MS = 15_000;

/** Counts saves, so an answer asked for before one is not taken for newer than it. */
let saves = 0;

/**
 * Runs a request — body included — and gives up after LOAD_TIMEOUT_MS: weak
 * reception should end in a message, not in a blank page.
 */
async function inTime<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOAD_TIMEOUT_MS);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export function loadSource(): Promise<FamilySource> {
  return inTime(async (signal) => {
    const response = await call('api/family', { cache: 'no-cache', signal });
    if (!response.ok) throw new Error(`api/family: ${response.status}`);
    etag = response.headers.get('ETag');
    return toSource((await response.json()) as FamilyPayload);
  });
}

/** The family again if it changed since it was loaded — someone else saved, say. */
export function fetchChanges(): Promise<FamilySource | undefined> {
  const asked = saves;
  return inTime(async (signal) => {
    const headers: Record<string, string> = etag ? { 'If-None-Match': etag } : {};
    const response = await call('api/family', { cache: 'no-cache', headers, signal });
    // A save went out meanwhile: this answer may be older than what it brought back.
    if (asked !== saves || response.status === 304 || !response.ok) return undefined;
    const payload = (await response.json()) as FamilyPayload;
    if (asked !== saves) return undefined;
    etag = response.headers.get('ETag');
    return toSource(payload);
  });
}

export async function saveEdits(edits: Edit[], message: string): Promise<Saved> {
  saves++;
  const response = await call('api/edits', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Stammbaum': 'edit' },
    body: JSON.stringify({ edits, message }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    family?: FamilyPayload;
    created?: Record<string, string>;
    renamed?: Record<string, string>;
    error?: string;
  };
  if (response.status === 409 && body.family) throw new SaveConflict(toSource(body.family), body.error ?? 'conflict');
  if (!response.ok || !body.family) throw new Error(body.error ?? `api/edits: ${response.status}`);
  etag = null;
  return { source: toSource(body.family), created: body.created ?? {}, renamed: body.renamed ?? {} };
}

/** The small version of a photo already in photos/. */
export async function uploadThumb(photo: string, image: Blob): Promise<void> {
  const response = await call(`api/photos?thumb=${encodeURIComponent(photo)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg', 'X-Stammbaum': 'edit' },
    body: image,
  });
  if (!response.ok) throw new Error(`api/photos: ${response.status}`);
}

/** Puts a picture into photos/; resolves to the file name it got there. */
export async function uploadPhoto(image: Blob, name: string): Promise<string> {
  const response = await call(`api/photos?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': image.type, 'X-Stammbaum': 'edit' },
    body: image,
  });
  const body = (await response.json().catch(() => ({}))) as { name?: string; error?: string };
  if (response.status === 415) throw new UnsupportedImage(body.error ?? 'api/photos: 415');
  // 413 is also a single picture over 15 MB ('too large'); this one is the folder.
  if (response.status === 413 && body.error === 'photos full') throw new PhotosFull(body.error);
  if (!response.ok || !body.name) throw new Error(body.error ?? `api/photos: ${response.status}`);
  return body.name;
}

/** The other homestack apps for the app switcher; none for a share link or when the server lists none. */
export async function loadApps(): Promise<Array<{ id: string; url: string }>> {
  const response = await call('api/apps', { cache: 'no-cache' }).catch(() => undefined);
  if (!response?.ok) return [];
  return ((await response.json()) as { apps?: Array<{ id: string; url: string }> }).apps ?? [];
}

// --- share links (only for whoever may edit: the owner) ---

/** The address another phone opens: the app's own, plus the link's path. */
export const shareUrl = (share: ShareInfo) => url(share.path);

export async function listShares(): Promise<ShareInfo[]> {
  const response = await call('api/shares', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`api/shares: ${response.status}`);
  return ((await response.json()) as { shares: ShareInfo[] }).shares;
}

export async function createShare(label: string, options: ShareOptions = {}): Promise<ShareInfo> {
  const response = await call('api/shares', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Stammbaum': 'edit' },
    body: JSON.stringify({ label, ...options }),
  });
  if (!response.ok) throw new Error(`api/shares: ${response.status}`);
  return ((await response.json()) as { share: ShareInfo }).share;
}

export async function deleteShare(id: string): Promise<void> {
  const response = await call(`api/shares/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'X-Stammbaum': 'edit' } });
  if (!response.ok && response.status !== 404) throw new Error(`api/shares: ${response.status}`);
}

// --- the history: earlier versions of family.md, and who changed what ---

export async function loadHistory(): Promise<{ versions: HistoryVersion[]; log: HistoryEntry[] }> {
  const response = await call('api/history', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`api/history: ${response.status}`);
  return (await response.json()) as { versions: HistoryVersion[]; log: HistoryEntry[] };
}

export async function loadVersion(name: string): Promise<string> {
  const response = await call(`api/history/${encodeURIComponent(name)}`, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`api/history: ${response.status}`);
  return ((await response.json()) as { markdown: string }).markdown;
}

/** Puts an earlier version back; the family as it is now goes into the history first. */
export async function restoreVersion(name: string): Promise<FamilySource> {
  saves++;
  const response = await call(`api/history/${encodeURIComponent(name)}/restore`, { method: 'POST', headers: { 'X-Stammbaum': 'edit' } });
  const body = (await response.json().catch(() => ({}))) as { family?: FamilyPayload; error?: string };
  if (!response.ok || !body.family) throw new Error(body.error ?? `api/history: ${response.status}`);
  etag = null;
  return toSource(body.family);
}

/** A whole family.md in place of the one there is — a GEDCOM file brought in; the old one goes into the history. */
export async function replaceFamily(markdown: string, message: string): Promise<FamilySource> {
  saves++;
  const response = await call('api/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Stammbaum': 'edit' },
    body: JSON.stringify({ markdown, message }),
  });
  const body = (await response.json().catch(() => ({}))) as { family?: FamilyPayload; error?: string };
  if (!response.ok || !body.family) throw new Error(body.error ?? `api/import: ${response.status}`);
  etag = null;
  return toSource(body.family);
}

// --- the calendar feed, and Contacts ---

/** The feed's secret address, absolute; `renew` makes a new one and the old one stops working. */
export async function calendarUrl(renew = false): Promise<string> {
  const response = await call('api/calendar', renew ? { method: 'POST', headers: { 'X-Stammbaum': 'edit' } } : { cache: 'no-cache' });
  if (!response.ok) throw new Error(`api/calendar: ${response.status}`);
  return url(((await response.json()) as { path: string }).path);
}

/** Contacts' address and its contacts' names — none when Contacts isn't linked. */
export async function loadPeople(): Promise<PeopleLinks> {
  const response = await call('api/people', { cache: 'no-cache' }).catch(() => undefined);
  if (!response?.ok) return { url: null, people: [] };
  return (await response.json()) as PeopleLinks;
}
