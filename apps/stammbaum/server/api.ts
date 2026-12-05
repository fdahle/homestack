import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFile, mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { buildCalendar } from './ics';
import { Family } from '../src/family';
import { parseFamily } from '../src/parser/parse';
import { tidyText } from '../src/parser/tidy';
import { applyEdits, asEdit, EditError, type Edit } from '../src/parser/write';

/**
 * The family as the app reads and changes it: `GET api/family`, `POST
 * api/edits`, `POST api/photos` and the pictures under `photos/`. Shared by
 * the production server and `npm run dev`.
 *
 * Every save first copies the old family.md into `history/` and notes who
 * changed what in `history/changes.log` — so the folder, backed up as it is,
 * carries its own history, and any earlier version can be put back by hand.
 */
export interface ApiOptions {
  /** The folder with family.md and photos/. */
  dataDir: string;
  /** Who is asking: the login the proxy in front vouches for. */
  user(request: IncomingMessage): string | undefined;
  /** Logins that may edit, lower case; empty means everyone who is logged in. */
  editors: string[];
  /** Whether the family may be changed at all. */
  writable: boolean;
  /**
   * Answer only requests addressed to this machine by name — for `npm run
   * dev`, where no proxy stands in front. Otherwise a page on some other site
   * could point its own name at 127.0.0.1 (DNS rebinding) and read, or change,
   * the family through the browser of whoever runs the dev server.
   */
  localOnly?: boolean;
  /**
   * Answer the family, its photos and the rest of api/ only to someone logged
   * in — for the server behind the proxy. The proxy should never let anyone
   * through without a login, but if one of its rules is ever too wide, the
   * family still stays shut. The page itself and its icons do not need this.
   */
  loginRequired?: boolean;
  /** How many bytes photos/ may hold; an upload that would go past it is turned away. (2 GB) */
  maxPhotoBytes?: number;
  /**
   * The logins that may use the app at all, lower case — the owner. Anyone else the proxy
   * lets through is turned away; relatives get a share link instead. `*`: everyone logged in.
   * Empty: nobody behind the proxy (loginRequired), everyone without it.
   */
  users?: string[];
  /** The other homestack apps for the app switcher (HOMESTACK_APPS); for the owner, not for share links. */
  apps?: Array<{ id: string; url: string }>;
  /**
   * Contacts' address in the browser and its contacts' names, for "In Contacts öffnen" on a
   * person's page (people.ts). Without it, api/people answers an empty list.
   */
  people?: () => Promise<PeopleLinks>;
}

/** Contacts' address in the browser and its contacts, for the owner's person pages. */
export interface PeopleLinks {
  url: string | null;
  people: Array<{ id: number | string; name: string }>;
}

/** What a share link leaves out, how long it works, and whose eyes it opens with. */
export interface ShareOptions {
  /** The last day the link works, YYYY-MM-DD; none: until it is deleted. */
  expires?: string | undefined;
  /** Whom the captions are written for when the link is opened: Tante Eva's own id. */
  viewer?: string | undefined;
  /** Leaves every `note=` out of the family the link shows. */
  hideNotes?: boolean | undefined;
  /** Leaves every `deathcause=` out. */
  hideCauses?: boolean | undefined;
}

/** A read-only link to the family, kept in shares.json: `share/<token>/` opens the app without a login. */
export interface Share extends ShareOptions {
  id: string;
  token: string;
  /** Who it was made for, as the owner wrote it. */
  label: string;
  /** ISO. */
  created: string;
}

/** What the owner's settings page gets about a link: its address relative to the app. */
export interface ShareInfo extends ShareOptions {
  id: string;
  label: string;
  created: string;
  path: string;
}

/** What the app gets: the file, and what goes with it. */
export interface FamilyPayload {
  markdown: string;
  /** Changes with every edit; lets the app notice someone else's. */
  version: string;
  /** File names in photos/. */
  photos: string[];
  /** The photos among them that have a small version for the bubbles. */
  thumbs: string[];
  /** When family.md last changed, ISO. */
  updated: string | undefined;
  /** Whether whoever asked may edit. */
  editable: boolean;
  /** Opened through a share link that says whom it is for: the captions are theirs. */
  share?: { viewer?: string | undefined };
}

/** A copy of family.md in history/, and when it was put there. */
export interface HistoryVersion {
  name: string;
  /** ISO. */
  time: string;
}

/** One line of history/changes.log. */
export interface HistoryEntry {
  time: string;
  user: string;
  message: string;
}

const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  svg: 'image/svg+xml',
};

/**
 * What may be uploaded, and how each starts — the bytes have to agree with
 * the type. No SVG: it can carry script, and these are served from the app's
 * own origin.
 */
const UPLOADS: Record<string, { extension: string; is: (head: Buffer) => boolean }> = {
  'image/jpeg': { extension: 'jpg', is: (head) => head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff },
  'image/png': { extension: 'png', is: (head) => head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { extension: 'webp', is: (head) => head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP' },
  'image/gif': { extension: 'gif', is: (head) => head.toString('latin1', 0, 4) === 'GIF8' },
  'image/avif': { extension: 'avif', is: (head) => head.toString('latin1', 4, 12) === 'ftypavif' },
};

/**
 * A photo opened on its own is shown, never run: an SVG put into photos/ by
 * hand may carry script, and it comes from the app's own origin.
 */
const PHOTO_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

const MAX_BODY = 256 * 1024;
const MAX_PHOTO = 15 * 1024 * 1024;
const MAX_PHOTO_BYTES = 2048 * 1024 * 1024;
const THUMB_SIZE = 512 * 1024;
const MAX_EDITS = 50;
/** How long the rest of a body that is too large is waited out before the connection closes. */
const LINGER = 2000;
/**
 * How long history/ keeps every earlier version of family.md: a busy evening
 * of relatives editing, and the weeks until someone notices a slip. Kept by
 * age, not by count, so no burst of saves can push the older versions out.
 */
const KEEP_ALL_DAYS = 30;
/** After that, the first version of each day stays this long — and then the first of each month, for good. */
const KEEP_DAILY_DAYS = 365;
const DAY = 24 * 60 * 60 * 1000;
/** How long a photo that nothing names stays in photos/ before the daily tidy-up takes it out. */
const UNUSED_PHOTO_DAYS = 30;
/** More share links than anyone hands out; a cap so the file stays small. */
const MAX_SHARES = 200;
/** A whole family brought in from a GEDCOM file: more than any family needs. */
const MAX_IMPORT = 8 * 1024 * 1024;
/** How many lines of changes.log the history page gets, the newest. */
const MAX_LOG = 500;
/** The names the server gives the copies in history/. */
const COPY_NAME = /^family-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.md$/;

type Next = () => void;

export interface FamilyApi {
  (request: IncomingMessage, response: ServerResponse, next: Next): void;
  /** Resolves once every save that has begun is written — for the server to wait on before it stops. */
  idle(): Promise<void>;
  /** Takes the photos out that nothing names any more (see unusedPhotos); the names of those that went. */
  tidyPhotos(now?: Date): Promise<string[]>;
}

export function familyApi(options: ApiOptions): FamilyApi {
  const file = path.join(options.dataDir, 'family.md');
  // One save at a time, so two people saving at once both land. Only the
  // reading and writing of files waits here: bodies are read before, so a
  // slow upload holds up nobody else.
  let queue: Promise<unknown> = Promise.resolve();
  const queued = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  };

  // Behind the proxy an empty list lets nobody in (a homestack.env that didn't load mustn't open the
  // family to every login); * lets in everyone the proxy lets through. On a laptop it stays open.
  const allowed = (user: string | undefined) => {
    const list = options.users ?? [];
    if (list.includes('*')) return !options.loginRequired || !!user;
    if (!list.length) return !options.loginRequired;
    return !!user && list.includes(user.toLowerCase());
  };
  const editable = (user: string | undefined) =>
    options.writable && !!user && allowed(user) && (options.editors.length === 0 || options.editors.includes(user.toLowerCase()));

  // Through a share link, the family without what the link leaves out (withoutPrivate).
  const payload = async (user: string | undefined, share?: Share): Promise<FamilyPayload> => {
    const markdown = share ? withoutPrivate(await readFamily(file), share) : await readFamily(file);
    const updated = await stat(file).then((s) => s.mtime.toISOString(), () => undefined);
    const photos = (await readdir(path.join(options.dataDir, 'photos')).catch(() => [] as string[])).filter((name) => extension(name) in IMAGE_TYPES);
    const small = new Set((await readdir(thumbFolder(options.dataDir)).catch(() => [] as string[])).map((name) => name.toLowerCase()));
    return {
      markdown,
      version: createHash('sha256').update(markdown).digest('hex').slice(0, 16),
      photos,
      thumbs: photos.filter((name) => small.has(thumbName(name))),
      updated,
      editable: share ? false : editable(user),
      ...(share?.viewer ? { share: { viewer: share.viewer } } : {}),
    };
  };

  /** Who may change the family with this request; answers and gives `undefined` if nobody. */
  const editor = (request: IncomingMessage, response: ServerResponse): string | undefined => {
    // A form on another site cannot send this header without the browser asking first.
    if (request.headers['x-stammbaum'] !== 'edit') {
      json(response, 403, { error: 'not from the app' });
      return undefined;
    }
    const user = options.user(request);
    if (!options.writable) json(response, 403, { error: 'read-only' });
    else if (!user) json(response, 401, { error: 'not logged in' });
    else if (!editable(user)) json(response, 403, { error: 'not allowed to edit' });
    else return user;
    return undefined;
  };

  const save = async (request: IncomingMessage, response: ServerResponse) => {
    const user = editor(request, response);
    if (!user) return;
    if (!contentType(request).startsWith('application/json')) return json(response, 415, { error: 'not JSON' });
    const raw = await body(request, response, MAX_BODY);
    if (!raw) return;

    let parsed: { edits?: unknown; message?: unknown } | null;
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch {
      return json(response, 400, { error: 'not JSON' });
    }
    const edits = parsed && typeof parsed === 'object' ? parsed.edits : undefined;
    if (!Array.isArray(edits) || edits.length === 0 || edits.length > MAX_EDITS) {
      return json(response, 400, { error: 'no edits' });
    }
    // Field by field, so a malformed edit is a 400 here rather than a crash in applyEdits.
    const checked = edits.map(asEdit);
    if (!checked.every((edit) => edit !== undefined)) return json(response, 400, { error: 'not an edit' });
    const message = String(parsed?.message ?? 'Änderung').replace(/\s+/g, ' ').trim().slice(0, 200);
    await queued(() => write(user, checked as Edit[], message, response));
  };

  /** family.md read, changed and written back — the part that waits its turn. */
  const write = async (user: string, edits: Edit[], message: string, response: ServerResponse) => {
    const before = await readFamily(file);
    let result: ReturnType<typeof applyEdits>;
    try {
      result = applyEdits(before, edits);
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      const status = error.reason === 'conflict' ? 409 : 400;
      return json(response, status, { error: error.message, family: await payload(user) });
    }

    // A tidy file stays tidy: whatever was added lands where it belongs.
    // One kept in an order of its own is left in it.
    if (tidyText(before) === before) result.markdown = tidyText(result.markdown);

    if (result.markdown !== before) {
      await keepHistory(options.dataDir, before, user, message);
      // Written next to the file and renamed over it: never half a family.md.
      await writeSafely(file, `${file}.saving`, result.markdown);
    }
    json(response, 200, { family: await payload(user), created: result.created, renamed: result.renamed });
  };

  /**
   * The small version of a photo, made by the browser that uploaded it — so
   * the server needs no image library. Always a JPEG, at most THUMB_SIZE.
   */
  const uploadThumb = async (request: IncomingMessage, response: ServerResponse, of: string) => {
    const user = editor(request, response);
    if (!user) return;
    if (contentType(request) !== 'image/jpeg') return json(response, 415, { error: 'not a JPEG' });
    const image = await body(request, response, THUMB_SIZE);
    if (!image) return;
    if (!UPLOADS['image/jpeg']!.is(image)) return json(response, 415, { error: 'not a JPEG' });
    await queued(async () => {
      const photos = await readdir(path.join(options.dataDir, 'photos')).catch(() => [] as string[]);
      const original = photos.find((name) => name.toLowerCase() === of.toLowerCase() && extension(name) in IMAGE_TYPES);
      if (!original) return json(response, 404, { error: 'no such photo' });
      const folder = thumbFolder(options.dataDir);
      await mkdir(folder, { recursive: true });
      await writeSafely(path.join(folder, thumbName(original)), path.join(folder, `.${thumbName(original)}.saving`), image);
      json(response, 200, { thumb: original });
    });
  };

  /**
   * A picture into photos/, under a free name built from `?name=` — `klaus.jpg`,
   * then `klaus-2.jpg`. Which person shows it is a separate edit of family.md.
   */
  const upload = async (request: IncomingMessage, response: ServerResponse, query: URLSearchParams) => {
    const of = query.get('thumb');
    if (of !== null) return uploadThumb(request, response, of);
    const user = editor(request, response);
    if (!user) return;
    const kind = UPLOADS[contentType(request)];
    if (!kind) return json(response, 415, { error: 'not a kind of picture that is taken' });
    const image = await body(request, response, MAX_PHOTO);
    if (!image) return;
    if (!kind.is(image)) return json(response, 415, { error: 'not that kind of picture' });

    // In the queue, so two uploads never pick the same free name.
    await queued(async () => {
      const folder = path.join(options.dataDir, 'photos');
      await mkdir(folder, { recursive: true });
      // A cap on the folder, so no editor — or a stolen login — can fill the disk 15 MB at a time.
      // Checked in the queue, so two uploads at once cannot both slip under it.
      if ((await folderSize(folder)) + image.length > (options.maxPhotoBytes ?? MAX_PHOTO_BYTES)) {
        return json(response, 413, { error: 'photos full' });
      }
      const taken = new Set((await readdir(folder)).map((name) => name.toLowerCase()));
      const stem = slug(query.get('name') ?? '') || 'photo';
      let name = `${stem}.${kind.extension}`;
      for (let n = 2; taken.has(name); n++) name = `${stem}-${n}.${kind.extension}`;

      await writeSafely(path.join(folder, name), path.join(folder, `.${name}.saving`), image);
      await appendFile(path.join(await historyFolder(options.dataDir), 'changes.log'), `${new Date().toISOString()}\t${user}\tFoto ${name} hochgeladen\n`, 'utf8');
      json(response, 200, { name });
    });
  };

  const sendFamily = async (request: IncomingMessage, response: ServerResponse, user: string | undefined, share?: Share) => {
    const family = await payload(user, share);
    // The names of the photos count, not just how many: one swapped for another by hand is a change.
    // So does whom a link is for: a link made anew for someone else is a different family to show.
    const pictures = createHash('sha256').update(JSON.stringify([family.photos, family.thumbs, family.share ?? null])).digest('hex').slice(0, 16);
    const etag = `"${family.version}-${family.editable ? 1 : 0}-${pictures}"`;
    response.setHeader('ETag', etag);
    // private: the family is for whoever logged in, never for a shared cache on the way.
    response.setHeader('Cache-Control', 'private, no-cache');
    if (request.headers['if-none-match'] === etag) {
      response.statusCode = 304;
      response.end();
    } else json(response, 200, family);
  };

  // --- share links: the family read-only, for relatives without a login ---

  const sharesFile = path.join(options.dataDir, 'shares.json');
  const shareInfo = ({ token, ...share }: Share): ShareInfo => ({ ...share, path: `share/${token}/` });

  /** The owner's list of links; only for someone who may edit. */
  const listShares = async (request: IncomingMessage, response: ServerResponse) => {
    if (!editable(options.user(request))) return json(response, 403, { error: 'not allowed' });
    json(response, 200, { shares: (await readShares(sharesFile)).map(shareInfo) });
  };

  const createShare = async (request: IncomingMessage, response: ServerResponse) => {
    const user = editor(request, response);
    if (!user) return;
    if (!contentType(request).startsWith('application/json')) return json(response, 415, { error: 'not JSON' });
    const raw = await body(request, response, 4096);
    if (!raw) return;
    let asked: Record<string, unknown>;
    try {
      asked = (JSON.parse(raw.toString('utf8')) as Record<string, unknown> | null) ?? {};
    } catch {
      return json(response, 400, { error: 'not JSON' });
    }
    const label = String(asked.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const chosen = shareOptions(asked);
    if (!chosen) return json(response, 400, { error: 'bad options' });
    await queued(async () => {
      const shares = await readShares(sharesFile);
      if (shares.length >= MAX_SHARES) return json(response, 400, { error: 'too many links' });
      const share: Share = { id: randomBytes(6).toString('hex'), token: randomBytes(24).toString('base64url'), label, created: new Date().toISOString(), ...chosen };
      await writeSafely(sharesFile, `${sharesFile}.saving`, JSON.stringify([...shares, share], null, 2));
      await appendFile(path.join(await historyFolder(options.dataDir), 'changes.log'), `${share.created}\t${user}\tLink geteilt${label ? `: ${label}` : ''}\n`, 'utf8');
      json(response, 200, { share: shareInfo(share) });
    });
  };

  const deleteShare = async (request: IncomingMessage, response: ServerResponse, id: string) => {
    const user = editor(request, response);
    if (!user) return;
    await queued(async () => {
      const shares = await readShares(sharesFile);
      const gone = shares.find((share) => share.id === id);
      if (!gone) return json(response, 404, { error: 'no such link' });
      await writeSafely(sharesFile, `${sharesFile}.saving`, JSON.stringify(shares.filter((share) => share !== gone), null, 2));
      await appendFile(path.join(await historyFolder(options.dataDir), 'changes.log'), `${new Date().toISOString()}\t${user}\tLink gelöscht${gone.label ? `: ${gone.label}` : ''}\n`, 'utf8');
      json(response, 200, { ok: true });
    });
  };

  /**
   * `share/<token>/…`: with a token from shares.json, the family, its photos and the page
   * itself — read-only, and nothing else of api/. The page asks for everything relative to
   * itself, so below the link it is the same app. A token that isn't there (any more) gets a 404.
   */
  const shared = async (request: IncomingMessage, response: ServerResponse, next: Next, token: string, rest: string | undefined, search: string) => {
    const share = findShare(await readShares(sharesFile), token);
    if (!share || expired(share, new Date())) {
      response.statusCode = 404;
      response.setHeader('Content-Type', 'text/plain; charset=utf-8');
      response.end('Dieser Link gilt nicht (mehr). — This link is no longer valid.');
      return;
    }
    if (rest === undefined) {
      // Without the slash, the page's relative addresses would leave the link.
      response.statusCode = 301;
      response.setHeader('Location', `/share/${token}/${search}`);
      response.end();
      return;
    }
    const reading = request.method === 'GET' || request.method === 'HEAD';
    if (/^\/(api|photos|thumbs)\//.test(rest) && options.localOnly && !localHost(request.headers.host)) {
      return json(response, 403, { error: 'not from this machine' });
    }
    if (rest === '/api/family' && request.method === 'GET') return sendFamily(request, response, undefined, share);
    if (rest.startsWith('/thumbs/') && reading) return thumb(options.dataDir, decode(rest.slice('/thumbs/'.length)), request, response);
    if (rest.startsWith('/photos/') && reading) return photo(options.dataDir, decode(rest.slice('/photos/'.length)), request, response);
    if (/^\/(api|photos|thumbs)\//.test(rest)) return json(response, 404, { error: 'not here' });
    // The page, its scripts and icons, from where they always are.
    request.url = `${rest}${search}`;
    next();
  };

  // --- the history: earlier versions of family.md, and who changed what ---

  const historyDir = path.join(options.dataDir, 'history');

  /** The copies, newest first, and the newest lines of changes.log, newest first. */
  const listHistory = async (response: ServerResponse) => {
    const names = (await readdir(historyDir).catch(() => [] as string[])).filter((name) => COPY_NAME.test(name)).sort().reverse();
    const versions: HistoryVersion[] = names.map((name) => ({ name, time: copyTime(name) }));
    const text = await readFile(path.join(historyDir, 'changes.log'), 'utf8').catch(() => '');
    const log: HistoryEntry[] = text
      .split('\n')
      .filter(Boolean)
      .slice(-MAX_LOG)
      .reverse()
      .map((line) => {
        const [time = '', user = '', ...message] = line.split('\t');
        return { time, user, message: message.join('\t') };
      });
    response.setHeader('Cache-Control', 'private, no-cache');
    json(response, 200, { versions, log });
  };

  /** One copy as it is, to look at or compare; only the names the server gives them. */
  const readCopy = (name: string | undefined) =>
    name && COPY_NAME.test(name) ? readFile(path.join(historyDir, name), 'utf8').catch(() => undefined) : Promise.resolve(undefined);

  const sendCopy = async (response: ServerResponse, name: string | undefined) => {
    const markdown = await readCopy(name);
    if (markdown === undefined) return json(response, 404, { error: 'no such version' });
    response.setHeader('Cache-Control', 'private, no-cache');
    json(response, 200, { name, markdown });
  };

  /**
   * family.md replaced as a whole — an earlier version put back, or a family brought in from
   * GEDCOM. Like any save: the file as it was goes into history/ first, so this can be undone too.
   */
  const replace = (user: string, markdown: string, message: string, response: ServerResponse) =>
    queued(async () => {
      const before = await readFamily(file);
      if (markdown !== before) {
        await keepHistory(options.dataDir, before, user, message);
        await writeSafely(file, `${file}.saving`, markdown);
      }
      json(response, 200, { family: await payload(user) });
    });

  const restore = async (request: IncomingMessage, response: ServerResponse, name: string | undefined) => {
    const user = editor(request, response);
    if (!user) return;
    const markdown = await readCopy(name);
    if (markdown === undefined || !name) return json(response, 404, { error: 'no such version' });
    await replace(user, markdown, `Version vom ${copyTime(name).slice(0, 16).replace('T', ' ')} zurückgeholt`, response);
  };

  /** A whole family file from the app — a GEDCOM file turned into family.md in the browser. */
  const importFamily = async (request: IncomingMessage, response: ServerResponse) => {
    const user = editor(request, response);
    if (!user) return;
    if (!contentType(request).startsWith('application/json')) return json(response, 415, { error: 'not JSON' });
    const raw = await body(request, response, MAX_IMPORT);
    if (!raw) return;
    let asked: { markdown?: unknown; message?: unknown } | null;
    try {
      asked = JSON.parse(raw.toString('utf8'));
    } catch {
      return json(response, 400, { error: 'not JSON' });
    }
    if (typeof asked?.markdown !== 'string' || asked.markdown.trim() === '') return json(response, 400, { error: 'no family' });
    const message = String(asked.message ?? 'Familie eingelesen').replace(/\s+/g, ' ').trim().slice(0, 200);
    await replace(user, asked.markdown, message, response);
  };

  // --- the calendar feed: birthdays and anniversaries for a calendar app, without a login ---

  const calendarFile = path.join(options.dataDir, 'calendar.json');
  const storedCalendarToken = () =>
    readFile(calendarFile, 'utf8').then(
      (text) => {
        const token = (JSON.parse(text) as { token?: unknown } | null)?.token;
        return typeof token === 'string' && token.length >= 16 ? token : undefined;
      },
      () => undefined,
    );

  /** The feed's secret address, made the first time it is asked for — or anew, and the old one stops working. */
  const calendarAddress = async (response: ServerResponse, renew: boolean) => {
    const token = await queued(async () => {
      const stored = renew ? undefined : await storedCalendarToken();
      if (stored) return stored;
      const made = randomBytes(24).toString('base64url');
      await writeSafely(calendarFile, `${calendarFile}.saving`, JSON.stringify({ token: made }));
      return made;
    });
    response.setHeader('Cache-Control', 'private, no-cache');
    json(response, 200, { path: `ics/${token}.ics` });
  };

  /** `ics/<token>.ics?lang=en&alarm=1`: the secret address is the key, as in Contacts and To-do. */
  const feed = async (response: ServerResponse, token: string, query: URLSearchParams) => {
    const stored = await storedCalendarToken();
    if (!stored || !sameText(token, stored)) return notFound(response);
    const family = new Family(parseFamily(await readFamily(file)));
    const calendar = buildCalendar(family, { lang: query.get('lang') === 'en' ? 'en' : 'de', alarm: query.get('alarm') === '1', now: new Date() });
    response.statusCode = 200;
    response.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    response.setHeader('Cache-Control', 'private, no-store');
    response.end(calendar);
  };

  /** Contacts' contacts by name, for "In Contacts öffnen" — an empty list when Contacts isn't linked or doesn't answer. */
  const sendPeople = async (response: ServerResponse) => {
    const links = options.people ? await options.people().catch(() => ({ url: null, people: [] })) : { url: null, people: [] };
    response.setHeader('Cache-Control', 'private, no-cache');
    json(response, 200, links);
  };

  const handle = (request: IncomingMessage, response: ServerResponse, next: Next) => {
    const fail = (error: unknown) => {
      console.error(error);
      if (!response.headersSent) json(response, 500, { error: 'server error' });
    };
    // Nothing in here may throw: an odd address is the asker's mistake, not the end of the server.
    const address = parseAddress(request.url);
    if (!address) return json(response, 400, { error: 'bad address' });
    const { pathname, searchParams } = address;
    const link = /^\/share\/([A-Za-z0-9_-]{16,64})(\/.*)?$/.exec(pathname);
    if (link) return void shared(request, response, next, link[1]!, link[2], address.search).catch(fail);
    const reading = request.method === 'GET' || request.method === 'HEAD';
    // The calendar feed: calendar apps have no login, its secret address is the key.
    const ics = /^\/ics\/([A-Za-z0-9_-]{16,64})\.ics$/.exec(pathname);
    if (ics && reading) {
      if (options.localOnly && !localHost(request.headers.host)) return json(response, 403, { error: 'not from this machine' });
      return void feed(response, ics[1]!, searchParams).catch(fail);
    }
    const data = /^\/(api|photos|thumbs)\//.test(pathname);
    if (options.localOnly && !localHost(request.headers.host) && data) {
      return json(response, 403, { error: 'not from this machine' });
    }
    if (options.loginRequired && data && !options.user(request)) {
      return json(response, 401, { error: 'not logged in' });
    }
    // Logged in, but not the owner: the family is for the owner, and for share links.
    if (data && !allowed(options.user(request))) {
      return json(response, 403, { error: 'not for this login' });
    }

    if (pathname === '/api/family' && request.method === 'GET') {
      sendFamily(request, response, options.user(request)).catch(fail);
    } else if (pathname === '/api/apps' && request.method === 'GET') {
      json(response, 200, { apps: options.apps ?? [] });
    } else if (pathname === '/api/shares' && request.method === 'GET') {
      listShares(request, response).catch(fail);
    } else if (pathname === '/api/shares' && request.method === 'POST') {
      createShare(request, response).catch(fail);
    } else if (pathname.startsWith('/api/shares/') && request.method === 'DELETE') {
      deleteShare(request, response, pathname.slice('/api/shares/'.length)).catch(fail);
    } else if (pathname === '/api/history' && request.method === 'GET') {
      listHistory(response).catch(fail);
    } else if (/^\/api\/history\/[^/]+\/restore$/.test(pathname) && request.method === 'POST') {
      restore(request, response, decode(pathname.slice('/api/history/'.length, -'/restore'.length))).catch(fail);
    } else if (pathname.startsWith('/api/history/') && request.method === 'GET') {
      sendCopy(response, decode(pathname.slice('/api/history/'.length))).catch(fail);
    } else if (pathname === '/api/import' && request.method === 'POST') {
      importFamily(request, response).catch(fail);
    } else if (pathname === '/api/calendar' && (request.method === 'GET' || request.method === 'POST')) {
      // A new address only from the app: a form on another site cannot send this header.
      if (request.method === 'POST' && request.headers['x-stammbaum'] !== 'edit') return json(response, 403, { error: 'not from the app' });
      calendarAddress(response, request.method === 'POST').catch(fail);
    } else if (pathname === '/api/people' && request.method === 'GET') {
      sendPeople(response).catch(fail);
    } else if (pathname === '/api/edits' && request.method === 'POST') {
      save(request, response).catch(fail);
    } else if (pathname === '/api/photos' && request.method === 'POST') {
      upload(request, response, searchParams).catch(fail);
    } else if (pathname.startsWith('/thumbs/') && reading) {
      thumb(options.dataDir, decode(pathname.slice('/thumbs/'.length)), request, response).catch(fail);
    } else if (pathname.startsWith('/photos/') && reading) {
      photo(options.dataDir, decode(pathname.slice('/photos/'.length)), request, response).catch(fail);
    } else {
      next();
    }
  };

  // In the queue, so it never runs between an upload and the save that names the photo.
  const tidyPhotos = (now = new Date()) => queued(() => removeUnusedPhotos(options.dataDir, now));

  return Object.assign(handle, { idle: () => queue.then(() => undefined), tidyPhotos });
}

/**
 * The pictures in photos/ that neither family.md nor any copy in history/ names, untouched for
 * UNUSED_PHOTO_DAYS: an upload whose save never came through, or one put in by hand and
 * forgotten. A photo taken off someone stays as long as an earlier version names it, so putting
 * that version back by hand still finds its pictures. Names count anywhere in the text and
 * whatever their case, so in doubt a photo stays; without a family.md nothing goes.
 */
export async function unusedPhotos(dataDir: string, now: Date): Promise<string[]> {
  const folder = path.join(dataDir, 'photos');
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const pictures = entries.filter((entry) => entry.isFile() && !entry.name.startsWith('.') && extension(entry.name) in IMAGE_TYPES).map((entry) => entry.name);
  const family = await readFamily(path.join(dataDir, 'family.md'));
  if (pictures.length === 0 || family.trim() === '') return [];
  const texts = [family];
  const history = path.join(dataDir, 'history');
  for (const name of await readdir(history).catch(() => [] as string[])) {
    if (name.endsWith('.md')) texts.push(await readFile(path.join(history, name), 'utf8'));
  }
  const named = texts.join('\n').toLowerCase();
  const unused: string[] = [];
  for (const name of pictures) {
    if (named.includes(name.toLowerCase())) continue;
    const { mtimeMs } = await stat(path.join(folder, name));
    if (now.getTime() - mtimeMs >= UNUSED_PHOTO_DAYS * DAY) unused.push(name);
  }
  return unused;
}

/** unusedPhotos out of photos/, with their small versions, each noted in changes.log. */
async function removeUnusedPhotos(dataDir: string, now: Date): Promise<string[]> {
  const unused = await unusedPhotos(dataDir, now);
  if (unused.length === 0) return [];
  const log = path.join(await historyFolder(dataDir), 'changes.log');
  for (const name of unused) {
    await rm(path.join(dataDir, 'photos', name), { force: true });
    await rm(path.join(thumbFolder(dataDir), thumbName(name)), { force: true });
    await appendFile(log, `${now.toISOString()}\tserver\tFoto ${name} entfernt (seit ${UNUSED_PHOTO_DAYS} Tagen nirgends genannt)\n`, 'utf8');
  }
  return unused;
}

/**
 * family.md as it is — empty only when there is none yet. Any other trouble
 * reading it is an error, never an empty family that the next save would
 * write over the real one.
 */
async function readFamily(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

/**
 * The share links in shares.json; none while there is no file. A file that can't be read or
 * makes no sense is an error, never an empty list the next new link would write over.
 */
async function readShares(file: string): Promise<Share[]> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error(`${file} is not a list`);
  return list.filter(
    (entry): entry is Share =>
      !!entry && typeof entry.id === 'string' && typeof entry.token === 'string' && entry.token.length >= 16 && typeof entry.label === 'string' && typeof entry.created === 'string',
  );
}

/**
 * What the owner asked a new link to be: the last day it works, whose eyes it opens with,
 * what it leaves out. `undefined` for anything that is not one of those.
 */
export function shareOptions(asked: Record<string, unknown>): ShareOptions | undefined {
  const options: ShareOptions = {};
  const { expires, viewer } = asked;
  if (expires !== undefined && expires !== null && expires !== '') {
    if (typeof expires !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expires) || new Date(`${expires}T00:00:00Z`).toISOString().slice(0, 10) !== expires) return undefined;
    options.expires = expires;
  }
  if (viewer !== undefined && viewer !== null && viewer !== '') {
    if (typeof viewer !== 'string' || viewer.length > 200) return undefined;
    options.viewer = viewer;
  }
  if (asked.hideNotes === true) options.hideNotes = true;
  if (asked.hideCauses === true) options.hideCauses = true;
  return options;
}

/** Whether a link's last day is over, by the server's clock. */
export function expired(share: ShareOptions, now: Date): boolean {
  if (!share.expires) return false;
  const pad = (n: number) => String(n).padStart(2, '0');
  return share.expires < `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The family as a share link shows it: without the notes and causes of death it leaves out.
 * Taken out of the file itself — the link can show family.md as text, too.
 */
export function withoutPrivate(markdown: string, share: ShareOptions): string {
  const fields = [...(share.hideNotes ? (['note'] as const) : []), ...(share.hideCauses ? (['deathcause'] as const) : [])];
  if (fields.length === 0) return markdown;
  const edits: Edit[] = [];
  for (const person of parseFamily(markdown).people.values()) {
    const set = Object.fromEntries(fields.filter((field) => person[field] !== undefined && !person.stub).map((field) => [field, null]));
    if (Object.keys(set).length > 0) edits.push({ kind: 'person', id: person.id, set });
  }
  if (edits.length === 0) return markdown;
  try {
    return applyEdits(markdown, edits).markdown;
  } catch {
    // A file the writer cannot follow: every such key goes, wherever it stands.
    const keys = new RegExp(`(^|\\s)(${fields.join('|')})=("(?:[^"\\\\]|\\\\.)*"|\\S+)`, 'gm');
    return markdown.replace(keys, '$1');
  }
}

/** `family-2026-10-14T11-40-31-535Z.md` → `2026-10-14T11:40:31.535Z`. */
function copyTime(name: string): string {
  const [, day, hours, minutes, seconds, millis] = COPY_NAME.exec(name) ?? [];
  return `${day}T${hours}:${minutes}:${seconds}.${millis}Z`;
}

/** Two secrets compared so that how long it takes says nothing about either. */
function sameText(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** The link with this token, compared so that how long it takes says nothing about the tokens. */
function findShare(shares: Share[], token: string): Share | undefined {
  const wanted = createHash('sha256').update(token).digest();
  let found: Share | undefined;
  for (const share of shares) {
    if (timingSafeEqual(createHash('sha256').update(share.token).digest(), wanted)) found = share;
  }
  return found;
}

/** Written to `temporary`, onto the disk, then renamed over `file`: never half a file, not even after a power cut. */
async function writeSafely(file: string, temporary: string, data: string | Buffer): Promise<void> {
  const handle = await open(temporary, 'w');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, file);
}

/** The old file into history/, and a line about the change into changes.log. */
async function keepHistory(dataDir: string, before: string, user: string, message: string): Promise<void> {
  const folder = await historyFolder(dataDir);
  const now = new Date();
  if (before !== '') {
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    await writeFile(path.join(folder, `family-${stamp}.md`), before, 'utf8');
    await Promise.all(outdatedCopies(await readdir(folder), now).map((name) => unlink(path.join(folder, name))));
  }
  await appendFile(path.join(folder, 'changes.log'), `${now.toISOString()}\t${user}\t${message}\n`, 'utf8');
}

/**
 * The copies in history/ that can go: enough stays to take back a slip,
 * without growing for ever. Everything from the last KEEP_ALL_DAYS; before
 * that, the first copy of each day — the family as it was when the day began
 * — and beyond KEEP_DAILY_DAYS, the first of each month. Days and months are
 * UTC, as the names are. Files not named the way the server names them stay.
 */
export function outdatedCopies(names: string[], now: Date): string[] {
  const kept = new Set<string>();
  const outdated: string[] = [];
  // Oldest first, so the first of each day or month is the one kept.
  for (const name of [...names].sort()) {
    const match = /^family-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.md$/.exec(name);
    if (!match) continue;
    const [, day, hours, minutes, seconds, millis] = match;
    const age = now.getTime() - Date.parse(`${day}T${hours}:${minutes}:${seconds}.${millis}Z`);
    if (!(age >= KEEP_ALL_DAYS * DAY)) continue;
    const period = age < KEEP_DAILY_DAYS * DAY ? day! : day!.slice(0, 7);
    if (kept.has(period)) outdated.push(name);
    else kept.add(period);
  }
  return outdated;
}

/** `localhost:5165`, `127.0.0.1`, `[::1]:5165` — a Host header that names this machine. */
export function localHost(host: string | undefined): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host ?? '');
}

async function historyFolder(dataDir: string): Promise<string> {
  const folder = path.join(dataDir, 'history');
  await mkdir(folder, { recursive: true });
  return folder;
}

/** `Klaus Bauer` → `klaus-bauer`: safe as a file name anywhere. */
function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** A picture from photos/, matched without regard to case, as the app does. */
async function photo(dataDir: string, name: string | undefined, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const folder = path.join(dataDir, 'photos');
  const match = name !== undefined && plain(name) ? (await readdir(folder).catch(() => [] as string[])).find((f) => f.toLowerCase() === name.toLowerCase()) : undefined;
  const type = match && IMAGE_TYPES[extension(match)];
  if (!match || !type) return notFound(response);
  await sendFile(request, response, path.join(folder, match), {
    'Content-Type': type,
    'Cache-Control': 'private, max-age=3600',
    'Content-Security-Policy': PHOTO_POLICY,
  });
}

/** The bytes in the files of a folder, not its subfolders: the small versions have a cap of their own. */
async function folderSize(folder: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    total += await stat(path.join(folder, entry.name)).then((s) => s.size, () => 0);
  }
  return total;
}

/** Small versions live next to the photos, hidden: photos/.thumbs/heinrich.jpg.jpg */
function thumbFolder(dataDir: string): string {
  return path.join(dataDir, 'photos', '.thumbs');
}

function thumbName(photo: string): string {
  return `${photo.toLowerCase()}.jpg`;
}

/** A photo's small version, or the 404 the app falls back from. */
async function thumb(dataDir: string, name: string | undefined, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (name === undefined || !plain(name)) return notFound(response);
  await sendFile(request, response, path.join(thumbFolder(dataDir), thumbName(name)), {
    'Content-Type': 'image/jpeg',
    'Cache-Control': 'private, max-age=3600',
    'Content-Security-Policy': PHOTO_POLICY,
  });
}

/** A plain file name only: nothing that could climb out of the folder. */
function plain(name: string): boolean {
  return !/[\\/]/.test(name) && !name.startsWith('.');
}

/**
 * A regular file as the response, with `headers` — or a 404 if there is
 * none. Says when it last changed, and answers a browser that has it already
 * with 304. A file that cannot be read, or a visitor who leaves halfway, ends
 * this response and nothing more.
 */
export async function sendFile(request: IncomingMessage, response: ServerResponse, file: string, headers: Record<string, string>): Promise<void> {
  let handle;
  try {
    handle = await open(file, 'r');
  } catch (error) {
    // No such file, a folder, or a name no file can have.
    if (['ENOENT', 'ENOTDIR', 'EISDIR', 'ENAMETOOLONG', 'ERR_INVALID_ARG_VALUE'].includes((error as NodeJS.ErrnoException).code ?? '')) return notFound(response);
    throw error;
  }
  let streaming = false;
  try {
    const info = await handle.stat();
    // A folder called x.jpg is no picture.
    if (!info.isFile()) return notFound(response);
    for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Last-Modified', info.mtime.toUTCString());
    // HTTP dates have whole seconds.
    if (Math.floor(info.mtimeMs / 1000) * 1000 <= Date.parse(String(request.headers['if-modified-since']))) {
      response.statusCode = 304;
      response.end();
      return;
    }
    response.setHeader('Content-Length', info.size);
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    // From here on the stream closes the file, however it ends.
    streaming = true;
    await pipeline(handle.createReadStream(), response).catch((error: unknown) => {
      // Half sent, or the visitor has gone: there is nothing left to answer.
      if (response.headersSent || response.destroyed) return;
      throw error;
    });
  } finally {
    if (!streaming) await handle.close();
  }
}

function notFound(response: ServerResponse): void {
  response.statusCode = 404;
  response.end('not found');
}

/** The path and query a request asks for, or `undefined` for one that makes no sense. */
export function parseAddress(url: string | undefined): URL | undefined {
  try {
    return new URL(url ?? '/', 'http://local');
  } catch {
    return undefined;
  }
}

/** `M%C3%BCller` → `Müller`, or `undefined` for something that is no such encoding. */
export function decode(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}

function extension(name: string): string {
  return name.split('.').pop()?.toLowerCase() ?? '';
}

function contentType(request: IncomingMessage): string {
  return String(request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(body));
}

class TooLarge extends Error {}

/**
 * The request body, or a rejection once it grows past `limit` — or says
 * it will, before any of it is read. The rest is left unread.
 */
function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (Number(request.headers['content-length']) > limit) return reject(new TooLarge());
    const chunks: Buffer[] = [];
    let size = 0;
    const collect = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        request.off('data', collect);
        request.pause();
        reject(new TooLarge());
      } else chunks.push(chunk);
    };
    request.on('data', collect);
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
    // Gone before the end; after it, this changes nothing.
    request.on('close', () => reject(new Error('request closed early')));
  });
}

/**
 * The body, or `undefined` once it has answered that it is too large. The
 * answer goes out at once and the connection closes; what is still on its
 * way is thrown away for LINGER first, or the browser could lose the answer
 * to a reset before reading it.
 */
async function body(request: IncomingMessage, response: ServerResponse, limit: number): Promise<Buffer | undefined> {
  try {
    return await readBody(request, limit);
  } catch (error) {
    if (!(error instanceof TooLarge)) throw error;
    const answer = JSON.stringify({ error: 'too large' });
    response.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(answer), Connection: 'close' });
    response.write(answer);
    const close = () => {
      clearTimeout(timer);
      if (!response.writableEnded) response.end();
    };
    const timer = setTimeout(close, LINGER).unref();
    request.once('end', close);
    request.resume();
    return undefined;
  }
}
