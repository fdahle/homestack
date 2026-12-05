import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { familyApi, localHost, outdatedCopies, type ApiOptions } from '../server/api';

const FILE = '# Test\n\n```family\nperson anna "Anna Berg" sex=f born=1950\nperson ben "Ben Berg" sex=m\nanna + ben married=1975\n```\n';

let dir: string;
let server: Server;
let base: string;
const others: Server[] = [];
const folders: string[] = [];

/** The api on a port of its own, with the 404 the real server falls back to. */
async function serve(options: Partial<ApiOptions> & { dataDir: string }): Promise<{ server: Server; base: string }> {
  const api = familyApi({
    user: (request) => (request.headers['remote-user'] as string | undefined) || undefined,
    editors: ['anna', 'ben'],
    writable: true,
    ...options,
  });
  const server = createServer((request, response) =>
    api(request, response, () => {
      response.statusCode = 404;
      response.end();
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'stammbaum-'));
  await writeFile(path.join(dir, 'family.md'), FILE);
  await mkdir(path.join(dir, 'photos'));
  await writeFile(path.join(dir, 'photos', 'Anna.JPG'), 'not really a picture');
  await writeFile(path.join(dir, 'secret.txt'), 'private');
  ({ server, base } = await serve({ dataDir: dir }));
});

afterAll(async () => {
  server.close();
  for (const other of others) other.close();
  for (const folder of folders) await rm(folder, { recursive: true, force: true });
  await rm(dir, { recursive: true, force: true });
});

const edit = (body: unknown, headers: Record<string, string> = {}, at = base) =>
  fetch(`${at}/api/edits`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Stammbaum': 'edit', 'Remote-User': 'anna', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const upload = (body: Buffer, type: string, headers: Record<string, string> = {}, at = base) =>
  fetch(`${at}/api/photos?name=Anna%20Berg`, {
    method: 'POST',
    headers: { 'Content-Type': type, 'X-Stammbaum': 'edit', 'Remote-User': 'anna', ...headers },
    body: new Uint8Array(body),
  });

/** A request exactly as written, past what fetch would tidy up first. */
const raw = (target: string, at = base) =>
  new Promise<number>((resolve, reject) => {
    const { hostname, port } = new URL(at);
    const sent = httpRequest({ hostname, port, path: target, method: 'GET' }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    sent.on('error', reject);
    sent.end();
  });

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

describe('the family api', () => {
  it('serves the file to anyone, but says only editors may change it', async () => {
    const anonymous = await (await fetch(`${base}/api/family`)).json();
    expect(anonymous).toMatchObject({ markdown: FILE, photos: ['Anna.JPG'], editable: false });
    const editor = await (await fetch(`${base}/api/family`, { headers: { 'Remote-User': 'Anna' } })).json();
    expect(editor.editable).toBe(true);
    const relative = await (await fetch(`${base}/api/family`, { headers: { 'Remote-User': 'cousin' } })).json();
    expect(relative.editable).toBe(false);
  });

  it('answers an unchanged family with 304', async () => {
    const first = await fetch(`${base}/api/family`);
    const again = await fetch(`${base}/api/family`, { headers: { 'If-None-Match': first.headers.get('ETag')! } });
    expect(again.status).toBe(304);
    // Only for whoever asked, never kept by a cache in between.
    expect(first.headers.get('Cache-Control')).toBe('private, no-cache');
  });

  it('gives a new ETag when a photo is swapped for another', async () => {
    const before = (await fetch(`${base}/api/family`)).headers.get('ETag');
    await rename(path.join(dir, 'photos', 'Anna.JPG'), path.join(dir, 'photos', 'Anna2.JPG'));
    try {
      expect((await fetch(`${base}/api/family`)).headers.get('ETag')).not.toBe(before);
    } finally {
      await rename(path.join(dir, 'photos', 'Anna2.JPG'), path.join(dir, 'photos', 'Anna.JPG'));
    }
  });

  it('refuses edits from outside the app, from nobody and from non-editors', async () => {
    const body = { edits: [{ kind: 'person', id: 'ben', set: { job: 'Koch' } }] };
    expect((await edit(body, { 'X-Stammbaum': 'nope' })).status).toBe(403);
    expect((await edit(body, { 'Remote-User': '' })).status).toBe(401);
    expect((await edit(body, { 'Remote-User': 'cousin' })).status).toBe(403);
    expect(await readFile(path.join(dir, 'family.md'), 'utf8')).toBe(FILE);
  });

  it('turns away what is not a list of edits', async () => {
    expect((await edit('{"edits": [')).status).toBe(400);
    expect((await edit('null')).status).toBe(400);
    expect((await edit({ edits: [] })).status).toBe(400);
    expect((await edit('{}', { 'Content-Type': 'text/plain' })).status).toBe(415);
    // Edits with fields that are not what they should be: a 400, not a crash.
    for (const bad of [
      null,
      'tidy',
      { kind: 'nope' },
      { kind: 'person', id: 'ben' },
      { kind: 'person', id: 'ben', set: { job: 3 } },
      { kind: 'person', id: 'ben', set: { password: 'x' } },
      { kind: 'person', id: 42, set: { job: 'Koch' } },
      { kind: 'add-child', parents: 'anna', child: 'ben' },
      { kind: 'add-person', ref: '$c', set: { name: 'C' }, near: { id: 'anna', side: 'up' } },
      { kind: 'merge', keep: 'anna' },
    ]) {
      expect((await edit({ edits: [bad] })).status).toBe(400);
    }
    expect(await readFile(path.join(dir, 'family.md'), 'utf8')).toBe(FILE);
  });

  it('turns away an edit that is too large, without waiting for all of it', async () => {
    // Sent in pieces with no length up front: the server has to count.
    const piece = new TextEncoder().encode(`{"edits": [${'0,'.repeat(64 * 1024)}`);
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        // Far more than the limit, and it would go on: the answer comes first.
        if (sent++ < 64) controller.enqueue(piece);
        else controller.close();
      },
    });
    const response = await fetch(`${base}/api/edits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Stammbaum': 'edit', 'Remote-User': 'anna' },
      body: endless,
      duplex: 'half',
    } as RequestInit);
    expect(response.status).toBe(413);
    expect(response.headers.get('connection')).toBe('close');
    expect(await readFile(path.join(dir, 'family.md'), 'utf8')).toBe(FILE);
  });

  it('saves an edit, keeps the old file and logs who did it', async () => {
    const response = await edit({
      edits: [{ kind: 'add-person', ref: '$c', set: { name: 'Clara Berg' } }, { kind: 'add-child', parents: ['anna', 'ben'], child: '$c' }],
      message: 'Clara Berg als Kind von Anna & Ben eingetragen',
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.created).toEqual({ $c: 'clara-berg' });
    expect(body.family.markdown).toContain('anna + ben married=1975 -> clara-berg');
    expect(await readFile(path.join(dir, 'family.md'), 'utf8')).toBe(body.family.markdown);
    expect(await readdir(dir)).not.toContain('family.md.saving');

    const history = await readdir(path.join(dir, 'history'));
    const copy = history.find((name) => name.startsWith('family-'))!;
    expect(await readFile(path.join(dir, 'history', copy), 'utf8')).toBe(FILE);
    expect(await readFile(path.join(dir, 'history', 'changes.log'), 'utf8')).toMatch(/\tanna\tClara Berg als Kind von Anna & Ben eingetragen\n$/);
  });

  it('turns a stale edit away with the family as it is now', async () => {
    const response = await edit({ edits: [{ kind: 'person', id: 'anna', set: { born: '1951' }, was: { born: '1949' } }] });
    expect(response.status).toBe(409);
    expect((await response.json()).family.markdown).toContain('born=1950');
  });

  it('saves edits that arrive at the same time one after the other', async () => {
    const results = await Promise.all([
      edit({ edits: [{ kind: 'person', id: 'anna', set: { job: 'Ärztin' } }] }),
      edit({ edits: [{ kind: 'person', id: 'ben', set: { job: 'Koch' } }] }),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const markdown = await readFile(path.join(dir, 'family.md'), 'utf8');
    expect(markdown).toContain('job=Ärztin');
    expect(markdown).toContain('job=Koch');
  });

  it('saves an edit while a slow upload is still on its way', async () => {
    let finish!: () => void;
    const slow = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(JPEG));
        finish = () => controller.close();
      },
    });
    const uploading = fetch(`${base}/api/photos?name=slow`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', 'X-Stammbaum': 'edit', 'Remote-User': 'anna' },
      body: slow,
      duplex: 'half',
    } as RequestInit);
    const saved = await edit({ edits: [{ kind: 'person', id: 'ben', set: { job: 'Bäcker' } }] });
    expect(saved.status).toBe(200);
    finish();
    const uploaded = await uploading;
    expect(await uploaded.json()).toEqual({ name: 'slow.jpg' });
  });

  it('takes uploaded pictures under a free name built from the one asked for', async () => {
    const first = await upload(JPEG, 'image/jpeg');
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ name: 'anna-berg.jpg' });
    expect(await (await upload(JPEG, 'image/jpeg')).json()).toEqual({ name: 'anna-berg-2.jpg' });
    expect(await readFile(path.join(dir, 'photos', 'anna-berg.jpg'))).toEqual(JPEG);
    expect((await fetch(`${base}/api/family`)).ok).toBe(true);
    expect((await (await fetch(`${base}/api/family`)).json()).photos).toContain('anna-berg-2.jpg');
    expect(await readFile(path.join(dir, 'history', 'changes.log'), 'utf8')).toContain('\tanna\tFoto anna-berg.jpg hochgeladen\n');

    // Not from the app, not an editor, not a picture, or not what it claims to be.
    expect((await upload(JPEG, 'image/jpeg', { 'X-Stammbaum': 'nope' })).status).toBe(403);
    expect((await upload(JPEG, 'image/jpeg', { 'Remote-User': 'cousin' })).status).toBe(403);
    expect((await upload(Buffer.from('<svg/>'), 'image/svg+xml')).status).toBe(415);
    expect((await upload(Buffer.from('<html>'), 'image/png')).status).toBe(415);
    expect((await readdir(path.join(dir, 'photos'))).sort()).toEqual(['Anna.JPG', 'anna-berg-2.jpg', 'anna-berg.jpg', 'slow.jpg']);
  });

  it('keeps a small version of a photo for the bubbles', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
    const thumb = (of: string, body: Buffer, type = 'image/jpeg') =>
      fetch(`${base}/api/photos?thumb=${encodeURIComponent(of)}`, {
        method: 'POST',
        headers: { 'Content-Type': type, 'X-Stammbaum': 'edit', 'Remote-User': 'anna' },
        body: new Uint8Array(body),
      });
    expect((await thumb('ANNA-BERG.jpg', jpeg)).status).toBe(200);
    const served = await fetch(`${base}/thumbs/anna-berg.jpg`);
    expect(served.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await served.arrayBuffer())).toEqual(jpeg);
    expect((await (await fetch(`${base}/api/family`)).json()).thumbs).toEqual(['anna-berg.jpg']);

    expect((await thumb('nobody.jpg', jpeg)).status).toBe(404);
    expect((await thumb('anna-berg.jpg', Buffer.from('<svg/>'), 'image/svg+xml')).status).toBe(415);
    expect((await thumb('anna-berg.jpg', Buffer.from('<svg/>'))).status).toBe(415);
    expect((await fetch(`${base}/thumbs/..%2Fanna-berg.jpg`)).status).toBe(404);
  });

  it('turns away a picture that is too large', async () => {
    const huge = Buffer.alloc(16 * 1024 * 1024, 0);
    huge.set([0xff, 0xd8, 0xff]);
    const response = await fetch(`${base}/api/photos?name=big`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', 'X-Stammbaum': 'edit', 'Remote-User': 'anna' },
      body: new Uint8Array(huge),
    });
    expect(response.status).toBe(413);
    expect(await readdir(path.join(dir, 'photos'))).not.toContain('big.jpg');
  });

  it('serves pictures whatever their case, and nothing outside photos/', async () => {
    expect((await fetch(`${base}/photos/anna.jpg`)).status).toBe(200);
    expect((await fetch(`${base}/photos/..%2Fsecret.txt`)).status).toBe(404);
    expect((await fetch(`${base}/photos/..%5Csecret.txt`)).status).toBe(404);
  });

  it('says when a picture changed, answers 304 when the browser has it, and never lets one run', async () => {
    for (const address of [`${base}/photos/anna.jpg`, `${base}/thumbs/anna-berg.jpg`]) {
      const first = await fetch(address);
      const changed = first.headers.get('last-modified')!;
      expect(Date.parse(changed)).toBeGreaterThan(0);
      expect(first.headers.get('content-security-policy')).toContain('sandbox');
      expect((await fetch(address, { headers: { 'If-Modified-Since': changed } })).status).toBe(304);
      expect((await fetch(address, { method: 'HEAD', headers: { 'If-Modified-Since': changed } })).status).toBe(304);
      const older = new Date(Date.parse(changed) - 60_000).toUTCString();
      expect((await fetch(address, { headers: { 'If-Modified-Since': older } })).status).toBe(200);
      const head = await fetch(address, { method: 'HEAD' });
      expect(head.status).toBe(200);
      expect(head.headers.get('content-length')).toBe(String((await first.arrayBuffer()).byteLength));
    }
  });

  it('answers addresses that make no sense, and keeps going', async () => {
    expect((await raw('/photos/%E0%A4%A')).toString()).toMatch(/^4\d\d$/);
    expect((await raw('/thumbs/%E0%A4%A')).toString()).toMatch(/^4\d\d$/);
    expect(await raw('//')).toBe(400);
    expect((await fetch(`${base}/api/family`)).status).toBe(200);
  });

  it('turns a folder that looks like a photo into a 404, and keeps going', async () => {
    await mkdir(path.join(dir, 'photos', 'folder.jpg'));
    await mkdir(path.join(dir, 'photos', '.thumbs', 'folder.jpg.jpg'), { recursive: true });
    expect((await fetch(`${base}/photos/folder.jpg`)).status).toBe(404);
    expect((await fetch(`${base}/thumbs/folder.jpg`)).status).toBe(404);
    expect((await fetch(`${base}/photos/anna.jpg`)).status).toBe(200);
  });

  // Windows has no such modes, and root reads everything anyway.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('answers a photo it may not read with 500, and keeps going', async () => {
    const locked = path.join(dir, 'photos', 'locked.jpg');
    await writeFile(locked, JPEG);
    await chmod(locked, 0o000);
    expect((await fetch(`${base}/photos/locked.jpg`)).status).toBe(500);
    expect((await fetch(`${base}/photos/anna.jpg`)).status).toBe(200);
    await chmod(locked, 0o644);
  });
});

describe('a family that may not be changed', () => {
  it('refuses edits and uploads to everyone', async () => {
    const readonly = await mkdtemp(path.join(tmpdir(), 'stammbaum-'));
    folders.push(readonly);
    await writeFile(path.join(readonly, 'family.md'), FILE);
    await mkdir(path.join(readonly, 'photos'));
    await writeFile(path.join(readonly, 'photos', 'anna.jpg'), JPEG);
    const { server, base } = await serve({ dataDir: readonly, writable: false });
    others.push(server);

    expect((await (await fetch(`${base}/api/family`, { headers: { 'Remote-User': 'anna' } })).json()).editable).toBe(false);
    expect((await edit({ edits: [{ kind: 'person', id: 'ben', set: { job: 'Koch' } }] }, {}, base)).status).toBe(403);
    expect((await upload(JPEG, 'image/jpeg', {}, base)).status).toBe(403);
    const thumb = await fetch(`${base}/api/photos?thumb=anna.jpg`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', 'X-Stammbaum': 'edit', 'Remote-User': 'anna' },
      body: new Uint8Array(JPEG),
    });
    expect(thumb.status).toBe(403);
    expect(await readFile(path.join(readonly, 'family.md'), 'utf8')).toBe(FILE);
    expect((await readdir(readonly)).sort()).toEqual(['family.md', 'photos']);
    expect(await readdir(path.join(readonly, 'photos'))).toEqual(['anna.jpg']);
  });
});

describe('a family.md that cannot be read', () => {
  it('is an error, never an empty family to save over it', async () => {
    const broken = await mkdtemp(path.join(tmpdir(), 'stammbaum-'));
    folders.push(broken);
    // A folder where the file should be: there, but not readable as a file.
    await mkdir(path.join(broken, 'family.md'));
    const { server, base } = await serve({ dataDir: broken });
    others.push(server);

    expect((await fetch(`${base}/api/family`)).status).toBe(500);
    const response = await edit({ edits: [{ kind: 'add-person', ref: '$c', set: { name: 'Clara Berg' } }] }, {}, base);
    expect(response.status).toBe(500);
    expect((await stat(path.join(broken, 'family.md'))).isDirectory()).toBe(true);
    expect(await readdir(broken)).toEqual(['family.md']);
  });

  it('starts empty only when there is none yet', async () => {
    const fresh = await mkdtemp(path.join(tmpdir(), 'stammbaum-'));
    folders.push(fresh);
    const { server, base } = await serve({ dataDir: fresh });
    others.push(server);
    expect((await (await fetch(`${base}/api/family`)).json()).markdown).toBe('');
  });
});

describe('the api behind the proxy', () => {
  it('keeps the family and its photos from anyone not logged in', async () => {
    const { server, base } = await serve({ dataDir: dir, loginRequired: true, users: ['*'] });
    others.push(server);
    for (const address of ['/api/family', '/photos/Anna.JPG', '/thumbs/anna-berg.jpg', '/api/whatever']) {
      expect((await fetch(`${base}${address}`)).status).toBe(401);
      expect((await fetch(`${base}${address}`, { headers: { 'Remote-User': ' ' } })).status).toBe(401);
    }
    expect((await upload(JPEG, 'image/jpeg', { 'Remote-User': '' }, base)).status).toBe(401);
    // Someone logged in — not only editors — reads it as before.
    expect((await fetch(`${base}/api/family`, { headers: { 'Remote-User': 'cousin' } })).status).toBe(200);
    expect((await fetch(`${base}/photos/Anna.JPG`, { headers: { 'Remote-User': 'cousin' } })).status).toBe(200);
    // The page and its icons are not the api's: they fall through to the server's own files.
    expect((await fetch(`${base}/index.html`)).status).toBe(404);
  });
});

describe('one owner, and share links for the family', () => {
  /** Behind the proxy, for anna alone; the fallback says what address it was asked for. */
  async function owned(users: string[] = ['anna']) {
    const folder = await mkdtemp(path.join(tmpdir(), 'stammbaum-share-'));
    folders.push(folder);
    await writeFile(path.join(folder, 'family.md'), FILE);
    await mkdir(path.join(folder, 'photos'));
    await writeFile(path.join(folder, 'photos', 'Anna.JPG'), 'not really a picture');
    const api = familyApi({
      dataDir: folder,
      user: (request) => (request.headers['remote-user'] as string | undefined) || undefined,
      editors: [],
      writable: true,
      loginRequired: true,
      users,
    });
    const server = createServer((request, response) => api(request, response, () => response.end(`page ${request.url}`)));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    others.push(server);
    return { folder, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  }
  const as = (login: string, init: RequestInit = {}) => ({ ...init, headers: { 'Remote-User': login, ...init.headers } });
  const make = (base: string, label: string, headers: Record<string, string> = { 'X-Stammbaum': 'edit' }) =>
    fetch(`${base}/api/shares`, as('anna', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ label }) }));

  it('lets only the owner in; anyone else logged in is turned away', async () => {
    const { base } = await owned();
    expect((await (await fetch(`${base}/api/family`, as('Anna'))).json()).editable).toBe(true);
    for (const address of ['/api/family', '/photos/Anna.JPG', '/api/shares']) {
      expect((await fetch(`${base}${address}`, as('cousin'))).status).toBe(403);
    }
    expect((await make(base, 'x', { 'X-Stammbaum': 'edit', 'Remote-User': 'cousin' })).status).toBe(403);
  });

  it('lets nobody in with no owner set, and everyone logged in with *', async () => {
    const nobody = await owned([]);
    expect((await fetch(`${nobody.base}/api/family`, as('anna'))).status).toBe(403);
    const everyone = await owned(['*']);
    expect((await fetch(`${everyone.base}/api/family`, as('cousin'))).status).toBe(200);
  });

  it('makes, lists and deletes links — only from the app', async () => {
    const { folder, base } = await owned();
    expect((await make(base, 'Oma', {})).status).toBe(403);
    const made = await make(base, '  Oma   und Opa ');
    expect(made.status).toBe(200);
    const { share } = await made.json();
    expect(share).toMatchObject({ label: 'Oma und Opa' });
    expect(share.path).toMatch(/^share\/[A-Za-z0-9_-]{32}\/$/);
    expect((await (await fetch(`${base}/api/shares`, as('anna'))).json()).shares).toEqual([share]);
    expect(await readFile(path.join(folder, 'history', 'changes.log'), 'utf8')).toContain('anna\tLink geteilt: Oma und Opa');

    expect((await fetch(`${base}/api/shares/${share.id}`, as('anna', { method: 'DELETE' }))).status).toBe(403);
    expect((await fetch(`${base}/api/shares/${share.id}`, as('anna', { method: 'DELETE', headers: { 'X-Stammbaum': 'edit' } }))).status).toBe(200);
    expect((await (await fetch(`${base}/api/shares`, as('anna'))).json()).shares).toEqual([]);
    expect((await fetch(`${base}/${share.path}api/family`)).status).toBe(404);
  });

  it('opens the family read-only with a link, without a login, and nothing more', async () => {
    const { base } = await owned();
    const { share } = await (await make(base, 'Tante Eva')).json();
    const link = `${base}/${share.path}`;
    const family = await fetch(`${link}api/family`);
    expect(family.status).toBe(200);
    expect(await family.json()).toMatchObject({ markdown: FILE, photos: ['Anna.JPG'], editable: false });
    expect((await fetch(`${link}photos/anna.jpg`)).status).toBe(200);
    // The page and its files, from where they always are
    expect(await (await fetch(`${link}assets/app.js?v=1`)).text()).toBe('page /assets/app.js?v=1');
    expect(await (await fetch(link)).text()).toBe('page /');
    const bare = await fetch(link.slice(0, -1), { redirect: 'manual' });
    expect(bare.status).toBe(301);
    expect(bare.headers.get('location')).toBe(`/${share.path}`);
    // No editing, no list of links, not even with a login's name along
    for (const [address, method] of [['api/edits', 'POST'], ['api/photos', 'POST'], ['api/shares', 'GET'], ['api/shares', 'POST']] as const) {
      expect((await fetch(`${link}${address}`, { method, headers: { 'X-Stammbaum': 'edit', 'Remote-User': 'anna', 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : null })).status).toBe(404);
    }
    // A made-up token: nothing
    expect((await fetch(`${base}/share/${'x'.repeat(32)}/api/family`)).status).toBe(404);
    expect((await fetch(`${base}/share/${'x'.repeat(32)}/`)).status).toBe(404);
  });
});

describe('a photos folder that is full', () => {
  it('turns an upload away with 413 before writing it', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'stammbaum-full-'));
    folders.push(folder);
    await writeFile(path.join(folder, 'family.md'), FILE);
    await mkdir(path.join(folder, 'photos'));
    await writeFile(path.join(folder, 'photos', 'big.jpg'), Buffer.alloc(90));
    const { server, base } = await serve({ dataDir: folder, maxPhotoBytes: 100 });
    others.push(server);
    expect((await upload(JPEG, 'image/jpeg', {}, base)).status).toBe(200);
    const full = await upload(JPEG, 'image/jpeg', {}, base);
    expect(full.status).toBe(413);
    expect(await full.json()).toEqual({ error: 'photos full' });
    expect((await readdir(path.join(folder, 'photos'))).sort()).toEqual(['anna-berg.jpg', 'big.jpg']);
  });
});

describe('the api for npm run dev', () => {
  /** A request with the Host header a browser would send for `host`. */
  const asked = (at: string, target: string, host: string) =>
    new Promise<number>((resolve, reject) => {
      const { hostname, port } = new URL(at);
      const sent = httpRequest({ hostname, port, path: target, headers: { Host: host } }, (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      });
      sent.on('error', reject);
      sent.end();
    });

  it('answers only what is addressed to this machine, against DNS rebinding', async () => {
    const { server, base } = await serve({ dataDir: dir, localOnly: true });
    others.push(server);
    const port = new URL(base).port;
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, 'LOCALHOST']) {
      expect(await asked(base, '/api/family', host)).toBe(200);
    }
    for (const host of [`evil.example:${port}`, 'localhost.evil.example', 'evil.example@localhost']) {
      expect(await asked(base, '/api/family', host)).toBe(403);
      expect(await asked(base, '/photos/Anna.JPG', host)).toBe(403);
    }
    // The rest is Vite's: its own check of the Host header comes after.
    expect(await asked(base, '/index.html', 'evil.example')).toBe(404);
  });

  it('tells a Host header naming this machine from any other', () => {
    expect(localHost('localhost:5165')).toBe(true);
    expect(localHost('127.0.0.1')).toBe(true);
    expect(localHost('[::1]:4173')).toBe(true);
    expect(localHost(undefined)).toBe(false);
    expect(localHost('127.0.0.1.nip.io')).toBe(false);
    expect(localHost('localhost:5165/evil')).toBe(false);
  });
});

describe('the history', () => {
  const NOW = new Date('2026-10-27T12:00:00.000Z');
  const copy = (iso: string) => `family-${iso.replace(/[:.]/g, '-')}.md`;

  it('keeps everything from the last month, however many saves there were', () => {
    const burst = Array.from({ length: 5000 }, (_, i) => copy(new Date(NOW.getTime() - i * 1000).toISOString()));
    const old = copy('2025-01-15T08:00:00.000Z');
    expect(outdatedCopies([...burst, old], NOW)).toEqual([]);
  });

  it('keeps the first of each day for a year, then the first of each month', () => {
    const names = [
      // Two months ago: the first of each day stays.
      copy('2026-08-20T09:00:00.000Z'),
      copy('2026-08-20T21:00:00.000Z'),
      copy('2026-08-21T10:00:00.000Z'),
      // Over a year ago: the first of the month stays.
      copy('2025-03-02T10:00:00.000Z'),
      copy('2025-03-28T10:00:00.000Z'),
      copy('2025-04-01T10:00:00.000Z'),
    ];
    expect(outdatedCopies([...names].reverse(), NOW).sort()).toEqual([
      copy('2025-03-28T10:00:00.000Z'),
      copy('2026-08-20T21:00:00.000Z'),
    ]);
  });

  it('leaves files alone that the server did not name', () => {
    expect(outdatedCopies(['changes.log', 'family-by-hand.md', 'family-2020-01-01.md'], NOW)).toEqual([]);
  });
});

describe('tidying photos/', () => {
  it('takes out only the old photos that neither family.md nor history/ names', async () => {
    const data = await mkdtemp(path.join(tmpdir(), 'stammbaum-tidy-'));
    folders.push(data);
    await mkdir(path.join(data, 'photos', '.thumbs'), { recursive: true });
    await mkdir(path.join(data, 'history'));
    await writeFile(path.join(data, 'family.md'), '```family\nperson anna "Anna" photo=anna.jpg\n```\n');
    await writeFile(path.join(data, 'history', 'family-2026-01-01T00-00-00-000Z.md'), 'person ben "Ben" photo=Ben.JPG\n');
    const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    for (const name of ['Anna.jpg', 'ben.jpg', 'lost.jpg', 'notes.txt']) {
      await writeFile(path.join(data, 'photos', name), 'x');
      await utimes(path.join(data, 'photos', name), old, old);
    }
    await writeFile(path.join(data, 'photos', 'fresh.jpg'), 'x');
    await writeFile(path.join(data, 'photos', '.thumbs', 'lost.jpg.jpg'), 'x');

    const api = familyApi({ dataDir: data, user: () => 'anna', editors: [], writable: true });
    expect(await api.tidyPhotos()).toEqual(['lost.jpg']);
    // Named now, named in an earlier version, too new, or no picture: they stay.
    expect((await readdir(path.join(data, 'photos'))).sort()).toEqual(['.thumbs', 'Anna.jpg', 'ben.jpg', 'fresh.jpg', 'notes.txt']);
    expect(await readdir(path.join(data, 'photos', '.thumbs'))).toEqual([]);
    expect(await readFile(path.join(data, 'history', 'changes.log'), 'utf8')).toContain('Foto lost.jpg entfernt');
    expect(await api.tidyPhotos()).toEqual([]);
  });

  it('takes nothing out while there is no family.md', async () => {
    const data = await mkdtemp(path.join(tmpdir(), 'stammbaum-tidy-'));
    folders.push(data);
    await mkdir(path.join(data, 'photos'));
    const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    await writeFile(path.join(data, 'photos', 'someone.jpg'), 'x');
    await utimes(path.join(data, 'photos', 'someone.jpg'), old, old);
    const api = familyApi({ dataDir: data, user: () => 'anna', editors: [], writable: true });
    expect(await api.tidyPhotos()).toEqual([]);
  });
});

describe('the history page', () => {
  async function fresh() {
    const folder = await mkdtemp(path.join(tmpdir(), 'stammbaum-history-'));
    folders.push(folder);
    await writeFile(path.join(folder, 'family.md'), FILE);
    const served = await serve({ dataDir: folder });
    others.push(served.server);
    return { folder, at: served.base };
  }
  const as = (init: RequestInit = {}) => ({ ...init, headers: { 'Remote-User': 'anna', ...init.headers } });

  it('lists the earlier versions and the log, newest first, shows one, and puts it back', async () => {
    const { folder, at } = await fresh();
    expect(await (await fetch(`${at}/api/history`, as())).json()).toEqual({ versions: [], log: [] });
    const changed = FILE.replace('born=1950', 'born=1951');
    expect((await edit({ edits: [{ kind: 'person', id: 'anna', set: { born: '1951' } }], message: 'Anna: Angaben geändert' }, {}, at)).status).toBe(200);
    const history = await (await fetch(`${at}/api/history`, as())).json();
    expect(history.versions).toHaveLength(1);
    expect(history.versions[0].name).toMatch(/^family-.*Z\.md$/);
    expect(history.log).toMatchObject([{ user: 'anna', message: 'Anna: Angaben geändert' }]);
    const { name } = history.versions[0];
    expect(await (await fetch(`${at}/api/history/${name}`, as())).json()).toEqual({ name, markdown: FILE });
    expect((await fetch(`${at}/api/history/..%2Ffamily.md`, as())).status).toBe(404);
    expect(await readFile(path.join(folder, 'family.md'), 'utf8')).toBe(changed);

    // Only from the app, only for an editor
    expect((await fetch(`${at}/api/history/${name}/restore`, as({ method: 'POST' }))).status).toBe(403);
    expect((await fetch(`${at}/api/history/${name}/restore`, { method: 'POST', headers: { 'X-Stammbaum': 'edit', 'Remote-User': 'cousin' } })).status).toBe(403);
    const back = await fetch(`${at}/api/history/${name}/restore`, as({ method: 'POST', headers: { 'X-Stammbaum': 'edit' } }));
    expect(back.status).toBe(200);
    expect((await back.json()).family.markdown).toBe(FILE);
    expect(await readFile(path.join(folder, 'family.md'), 'utf8')).toBe(FILE);
    // What was there before putting it back went into the history too: it can be undone.
    const after = await (await fetch(`${at}/api/history`, as())).json();
    expect(after.versions).toHaveLength(2);
    expect(after.log[0].message).toMatch(/^Version vom \d{4}-\d{2}-\d{2} \d{2}:\d{2} zurückgeholt$/);
  });

  it('takes a whole family from the app (GEDCOM), keeping the old one', async () => {
    const { folder, at } = await fresh();
    const post = (body: unknown, headers: Record<string, string> = { 'X-Stammbaum': 'edit' }) =>
      fetch(`${at}/api/import`, as({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }));
    expect((await post({ markdown: 'x' }, {})).status).toBe(403);
    expect((await post({ markdown: '  ' })).status).toBe(400);
    const other = '# Neu\n\n```family\nperson zoe "Zoe"\n```\n';
    expect((await post({ markdown: other, message: 'GEDCOM eingelesen: neu.ged' })).status).toBe(200);
    expect(await readFile(path.join(folder, 'family.md'), 'utf8')).toBe(other);
    const history = await (await fetch(`${at}/api/history`, as())).json();
    expect(history.log[0]).toMatchObject({ user: 'anna', message: 'GEDCOM eingelesen: neu.ged' });
    expect(await (await fetch(`${at}/api/history/${history.versions[0].name}`, as())).json()).toMatchObject({ markdown: FILE });
  });
});

describe('the calendar feed', () => {
  it('has a secret address, made on asking, renewed from the app only; a wrong one gets a 404', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'stammbaum-ics-'));
    folders.push(folder);
    await writeFile(path.join(folder, 'family.md'), '```family\nperson anna "Anna Berg" born=1990-12-10\n```\n');
    const { server: own, base: at } = await serve({ dataDir: folder, loginRequired: true, users: ['anna'] });
    others.push(own);
    expect((await fetch(`${at}/api/calendar`)).status).toBe(401);
    const { path: feed } = await (await fetch(`${at}/api/calendar`, { headers: { 'Remote-User': 'anna' } })).json();
    expect(feed).toMatch(/^ics\/[A-Za-z0-9_-]{32}\.ics$/);
    expect((await (await fetch(`${at}/api/calendar`, { headers: { 'Remote-User': 'anna' } })).json()).path).toBe(feed);
    // Without a login: calendar apps have none
    const calendar = await fetch(`${at}/${feed}`);
    expect(calendar.status).toBe(200);
    expect(calendar.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(await calendar.text()).toContain('SUMMARY:Anna Berg wird');
    expect((await fetch(`${at}/ics/${'x'.repeat(32)}.ics`)).status).toBe(404);

    expect((await fetch(`${at}/api/calendar`, { method: 'POST', headers: { 'Remote-User': 'anna' } })).status).toBe(403);
    const renewed = await (await fetch(`${at}/api/calendar`, { method: 'POST', headers: { 'Remote-User': 'anna', 'X-Stammbaum': 'edit' } })).json();
    expect(renewed.path).not.toBe(feed);
    expect((await fetch(`${at}/${feed}`)).status).toBe(404);
  });
});

describe('share links that end, are for someone, and leave things out', () => {
  it('leaves out notes and causes of death, opens with the viewer, and stops after its last day', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'stammbaum-share-options-'));
    folders.push(folder);
    const family = '```family\nperson anna "Anna Berg" note="nur für uns" died=2020 deathcause=Krebs\nperson ben "Ben Berg" note=privat\n```\n';
    await writeFile(path.join(folder, 'family.md'), family);
    const { server: own, base: at } = await serve({ dataDir: folder, editors: [] });
    others.push(own);
    const make = (body: unknown) =>
      fetch(`${at}/api/shares`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Stammbaum': 'edit', 'Remote-User': 'anna' }, body: JSON.stringify(body) });
    expect((await make({ label: 'x', expires: '2026-02-30' })).status).toBe(400);
    expect((await make({ label: 'x', viewer: 5 })).status).toBe(400);

    const { share } = await (await make({ label: 'Tante Eva', viewer: 'ben', hideNotes: true, hideCauses: true, expires: '2999-12-31' })).json();
    expect(share).toMatchObject({ label: 'Tante Eva', viewer: 'ben', hideNotes: true, hideCauses: true, expires: '2999-12-31' });
    expect(share.token).toBeUndefined();
    const shown = await (await fetch(`${at}/${share.path}api/family`)).json();
    expect(shown.share).toEqual({ viewer: 'ben' });
    expect(shown.editable).toBe(false);
    expect(shown.markdown).toBe('```family\nperson anna "Anna Berg" died=2020\nperson ben "Ben Berg"\n```\n');
    // The family itself keeps them
    expect(await readFile(path.join(folder, 'family.md'), 'utf8')).toBe(family);

    const plain = (await (await make({ label: 'alles' })).json()).share;
    expect((await (await fetch(`${at}/${plain.path}api/family`)).json()).markdown).toBe(family);

    const over = (await (await make({ label: 'gestern', expires: '2000-01-01' })).json()).share;
    expect((await fetch(`${at}/${over.path}api/family`)).status).toBe(404);
    expect((await fetch(`${at}/${over.path}`)).status).toBe(404);
  });
});

describe('Contacts, for "In Contacts öffnen"', () => {
  it('answers what people.ts found, or an empty list without it', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'stammbaum-people-'));
    folders.push(folder);
    await writeFile(path.join(folder, 'family.md'), FILE);
    const { server: without, base: plain } = await serve({ dataDir: folder });
    const { server: linked, base: at } = await serve({ dataDir: folder, people: async () => ({ url: 'https://contacts.example.org', people: [{ id: 7, name: 'Anna Berg' }] }) });
    others.push(without, linked);
    expect(await (await fetch(`${plain}/api/people`)).json()).toEqual({ url: null, people: [] });
    expect(await (await fetch(`${at}/api/people`)).json()).toEqual({ url: 'https://contacts.example.org', people: [{ id: 7, name: 'Anna Berg' }] });
  });
});
