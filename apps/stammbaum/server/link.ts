import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { upcoming } from '../src/calendar';
import { Family } from '../src/family';
import { parseFamily } from '../src/parser/parse';
import { isDeceased, unionStatus, type Person } from '../src/parser/types';
import { anniversaryIn, isStandIn, OLDEST, parseDate, today as todayParts, type DateParts } from '../src/ui/format';

/**
 * The link API for the other homestack apps, server to server, as the kit's
 * kit/server/links.js has it for the others: over the shared Docker network,
 * never through nginx or Authelia, so it comes before the proxy's checks and the
 * token is the key. LINK_TOKEN holds one token per app that may ask (Start's, Fernweh's and
 * Calendar's STAMMBAUM_LINK_TOKEN), separated by spaces; without it, the token
 * derived from HOMESTACK_LINK_SECRET. With neither, the routes aren't there (404);
 * a missing or wrong token gets a 401. There is one family, so `?user=` is ignored.
 *
 *   GET /api/link/today   (Start, its overview of the day)
 *   → { birthdays: [{ id, name, date, age, path }],
 *       anniversaries: [{ id, names, date, years, kind: 'married' | 'together', path }] }
 *   The birthdays of the living and the anniversaries of lasting partnerships of the next
 *   14 days (today included), 8 of each, soonest first. Only the day and the age they turn
 *   leave Stammbaum, not the birth date.
 *
 *   GET /api/link/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD   (Calendar; at most 120 days)
 *   → { events: [{ id, title, date, kind: 'birthday' | 'anniversary', age?, years?, partnership?, detail, path }] }
 *   Birthdays (age: the one they turn) and anniversaries (years: how many; partnership:
 *   'married' or 'together'; title: the couple), as for Start; detail is empty.
 *
 *   GET /api/link/places   (Fernweh, relatives on its map)
 *   → { people: [{ id, name, place, years, path }] }
 *   Everyone with a place: where they live — or lived — if the file says, else where they were
 *   born. years: `1920–1990`, `*1985`, `†1990` or ''. Nothing else of them: no dates beyond
 *   the years, no notes, no photos.
 *
 *   GET /api/link/search?q=<text>   (Start's search across the apps; 2 to 100 characters)
 *   → { hits: [{ id, title, detail, path, image? }], more }
 *   Contacts by name, nickname, places, job or year of birth, as the app's own search
 *   (case, accents and umlauts don't matter); at most 6, more counts the rest. detail:
 *   the years and where they live; image: the small photo, behind the login.
 *
 * path opens the person (or the dates page) in Stammbaum: `/#/p/<id>`.
 */

const digest = (text: string) => createHash('sha256').update(text).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/** The tokens Stammbaum is asked with: LINK_TOKEN, else the one from HOMESTACK_LINK_SECRET. */
export function linkTokens(env: NodeJS.ProcessEnv = process.env): string[] {
  const own = String(env.LINK_TOKEN ?? '').split(/[\s,]+/).filter(Boolean);
  if (own.length) return own;
  const secret = String(env.HOMESTACK_LINK_SECRET ?? '').trim();
  return secret ? [createHmac('sha256', secret).update('homestack-link:stammbaum').digest('hex')] : [];
}

export interface LinkOptions {
  dataDir: string;
  tokens: string[];
  /** For the tests: what today is. */
  now?: () => Date;
}

class BadRequest extends Error {}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Required<DateParts>) => `${d.y}-${pad(d.m)}-${pad(d.d)}`;
const personPath = (id: string) => `/#/p/${encodeURIComponent(id)}`;
const living = (person: Person | undefined): person is Person => !!person && !isDeceased(person) && !isStandIn(person);
const couple = (people: Person[]) => people.map((p) => p.name).join(' & ');

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  response.end(JSON.stringify(body));
}

/** ?from=…&to=…: real days, `to` not before `from`, at most 120 days apart. */
function range(params: URLSearchParams): { from: string; to: string } {
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  // A real day: 2026-02-30 doesn't come back as itself
  const ok = (d: string) => DAY.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
  if (!ok(from) || !ok(to) || to < from || Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 120 * 86_400_000) {
    throw new BadRequest('bad_range');
  }
  return { from, to };
}

/** The birthdays and anniversaries between two days, both included. */
export function between(family: Family, from: string, to: string) {
  const events: Array<{
    id: string; title: string; date: string; kind: 'birthday' | 'anniversary'; age?: number; years?: number;
    partnership?: 'married' | 'together'; detail: string; path: string;
  }> = [];
  const years = [Number(from.slice(0, 4)), Number(to.slice(0, 4))];
  const each = (date: string | undefined, add: (day: string, years: number) => void) => {
    const start = parseDate(date);
    if (!start?.m || !start.d) return;
    for (let y = years[0]!; y <= years[1]!; y++) {
      const day = iso(anniversaryIn(start, y));
      if (day >= from && day <= to && y - start.y > 0) add(day, y - start.y);
    }
  };
  for (const person of family.people()) {
    if (!living(person)) continue;
    each(person.born, (date, age) => {
      if (age <= OLDEST) events.push({ id: `b-${person.id}-${date}`, title: person.name, date, kind: 'birthday', age, detail: '', path: personPath(person.id) });
    });
  }
  family.graph.unions.forEach((union, index) => {
    const status = unionStatus(union);
    if (status !== 'married' && status !== 'together') return;
    const partners = union.partners.map((id) => family.person(id));
    if (partners.length !== 2 || !partners.every(living)) return;
    const since = status === 'married' ? union.married : union.together;
    each(since, (date, n) => {
      events.push({ id: `a-${index}-${date}`, title: couple(partners as Person[]), date, kind: 'anniversary', years: n, partnership: status, detail: '', path: personPath(partners[0]!.id) });
    });
  });
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

/** Start's card: the next 14 days. */
export function todayCard(family: Family, now: Date) {
  const occasions = upcoming(family, todayParts(now), 13).filter((o) => o.people.every(living));
  const birthdays = occasions.filter((o) => o.kind === 'birthday').slice(0, 8).map((o) => ({
    id: o.people[0]!.id,
    name: o.people[0]!.name,
    date: iso(o.date),
    age: o.years,
    path: personPath(o.people[0]!.id),
  }));
  const anniversaries = occasions.filter((o) => o.kind !== 'birthday').slice(0, 8).map((o) => ({
    id: o.people.map((p) => p.id).join('+'),
    names: couple(o.people),
    date: iso(o.date),
    years: o.years,
    kind: o.kind as 'married' | 'together',
    path: personPath(o.people[0]!.id),
  }));
  return { birthdays, anniversaries };
}

/** Start's search. photos: the file names with a small version, lower case. */
export function searchPeople(family: Family, rawQuery: string | null, thumbs: Set<string>) {
  const q = (rawQuery ?? '').trim();
  if (q.length < 2 || q.length > 100) throw new BadRequest('bad_query');
  const found = family.search(q, { limit: 1000 }).filter((p) => !isStandIn(p));
  const hits = found.slice(0, 6).map((person) => {
    const born = parseDate(person.born)?.y;
    const died = parseDate(person.died)?.y;
    const years = born && died ? `${born}–${died}` : born ? `* ${born}` : died ? `† ${died}` : '';
    const photo = person.photo && thumbs.has(person.photo.toLowerCase()) ? `/thumbs/${encodeURIComponent(person.photo)}` : undefined;
    return {
      id: person.id,
      title: person.name,
      detail: [years, person.lives].filter(Boolean).join(' · '),
      path: personPath(person.id),
      ...(photo && { image: photo }),
    };
  });
  return { hits, more: Math.max(0, found.length - hits.length) };
}

/** Fernweh's map: everyone with a place, and the years they lived. */
export function placesOf(family: Family) {
  const people = family.people().filter((person) => !isStandIn(person) && !person.stub && (person.lives || person.birthplace));
  return {
    people: people.map((person) => {
      const born = parseDate(person.born)?.y;
      const died = parseDate(person.died)?.y;
      return {
        id: person.id,
        name: person.name,
        place: (person.lives || person.birthplace)!,
        years: born && died ? `${born}–${died}` : born ? `*${born}` : died ? `†${died}` : '',
        path: personPath(person.id),
      };
    }),
  };
}

/**
 * The handler: answers /api/link/… and returns true, or returns false for anything else.
 * Call it before the proxy's checks.
 */
export function linkApi(options: LinkOptions) {
  const now = options.now ?? (() => new Date());
  const file = path.join(options.dataDir, 'family.md');

  const family = async () => new Family(parseFamily(await readFile(file, 'utf8').catch(() => '')));
  const thumbs = async () => {
    const names = await readdir(path.join(options.dataDir, 'photos', '.thumbs')).catch(() => [] as string[]);
    return new Set(names.filter((n) => n.endsWith('.jpg')).map((n) => n.slice(0, -'.jpg'.length).toLowerCase()));
  };

  return (request: IncomingMessage, response: ServerResponse): boolean => {
    // An address that makes no sense is for the rest of the server to turn away
    if (!request.url?.startsWith('/api/link/')) return false;
    const url = new URL(request.url, 'http://link');
    if (!options.tokens.length) {
      send(response, 404, { error: 'not_found' });
      return true;
    }
    const given = /^Bearer\s+(\S+)\s*$/i.exec(String(request.headers.authorization ?? ''))?.[1];
    // Every token is compared, so the time taken doesn't say which one nearly matched
    if (!given || !options.tokens.map((t) => same(given, t)).includes(true)) {
      send(response, 401, { error: 'wrong_token' }, { 'WWW-Authenticate': 'Bearer' });
      return true;
    }
    if (request.method !== 'GET') {
      send(response, 405, { error: 'not_allowed' });
      return true;
    }
    const answer = async () => {
      switch (url.pathname) {
        case '/api/link/today':
          return todayCard(await family(), now());
        case '/api/link/calendar': {
          const { from, to } = range(url.searchParams);
          return { events: between(await family(), from, to) };
        }
        case '/api/link/places':
          return placesOf(await family());
        case '/api/link/search':
          return searchPeople(await family(), url.searchParams.get('q'), await thumbs());
        default:
          return undefined;
      }
    };
    answer().then(
      (body) => (body === undefined ? send(response, 404, { error: 'not_found' }) : send(response, 200, body)),
      (error: unknown) => {
        if (error instanceof BadRequest) return send(response, 400, { error: error.message });
        console.error(error);
        send(response, 500, { error: 'server error' });
      },
    );
    return true;
  };
}
