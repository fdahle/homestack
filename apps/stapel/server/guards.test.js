// The shared catalog: what others have marked only an admin may change. Runs the real server
// on an empty database, with logins through a (pretend) Authelia: the first one is the admin.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const dataDir = mkdtempSync(join(tmpdir(), 'stapel-test-'));
const port = 40000 + Math.floor(Math.random() * 20000);
let server;

before(async () => {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('./server.js', import.meta.url))], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, AUTH_PROXY_SECRET: 'test-secret', AUTH_PROXY_USERS: '', ADMIN_USER: '', COMICVINE_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => String(d).includes('listening') && resolve());
    server.on('exit', (code) => reject(new Error(`server exited (${code})`)));
  });
});

after(() => {
  server?.kill();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // Windows may still hold the database for a moment
  }
});

async function as(user, method, path, body, raw) {
  const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method,
    headers: {
      'x-auth-proxy-secret': 'test-secret',
      'remote-user': user,
      ...(raw ? { 'content-type': 'image/png' } : body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

test('changes to what others use are for an admin only', async () => {
  assert.equal((await as('admin', 'GET', '/me')).body.is_admin, true);
  assert.equal((await as('carol', 'GET', '/me')).body.is_admin, false);

  // Bob enters a series by hand and owns #1
  const { body: { id: seriesId } } = await as('bob', 'POST', '/series', { name: 'Testserie', issues: '1-3' });
  const { body: { issues } } = await as('bob', 'GET', `/series/${seriesId}`);
  const [one, two] = issues;
  assert.equal((await as('bob', 'POST', '/status', { ids: [one.id], owned: true })).status, 200);

  // Carol may not change any of it
  assert.equal((await as('carol', 'PATCH', `/series/${seriesId}`, { name: 'Weg' })).status, 403);
  assert.equal((await as('carol', 'POST', `/series/${seriesId}/issues`, { numbers: '1-4000' })).status, 403);
  assert.equal((await as('carol', 'PATCH', `/issues/${one.id}`, { title: 'Weg' })).status, 403);
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  assert.equal((await as('carol', 'PUT', `/issues/${one.id}/cover`, undefined, png)).status, 403);
  // A scan still goes through, it just doesn't write the code into the shared issue
  assert.equal((await as('carol', 'POST', `/issues/${one.id}/code`, { code: '9783551796127' })).status, 200);
  const scanned = (await as('bob', 'GET', `/issues/${one.id}`)).body.issue;
  assert.equal(scanned.isbn ?? scanned.barcode, null);

  // Bob and the admin may
  assert.equal((await as('bob', 'PATCH', `/issues/${one.id}`, { title: 'Eins' })).status, 200);
  assert.equal((await as('admin', 'PATCH', `/series/${seriesId}`, { name: 'Testserie 2' })).status, 200);
  assert.equal((await as('bob', 'GET', `/series/${seriesId}`)).body.series.name, 'Testserie 2');

  // A rating set and taken back leaves nothing behind, so #2 is free again for Bob
  await as('carol', 'PATCH', `/issues/${two.id}/mine`, { rating: 3 });
  assert.equal((await as('bob', 'PATCH', `/issues/${two.id}`, { title: 'Zwei' })).status, 403);
  await as('carol', 'PATCH', `/issues/${two.id}/mine`, { rating: 0 });
  assert.equal((await as('bob', 'PATCH', `/issues/${two.id}`, { title: 'Zwei' })).status, 200);
});

test('a GCD series is not edited by hand', async () => {
  const db = new DatabaseSync(join(dataDir, 'stapel.db'));
  const { lastInsertRowid } = db.prepare("INSERT INTO series (gcd_id, name, created_at) VALUES (4711, 'Aus GCD', '2026-01-01')").run();
  db.close();
  assert.equal((await as('admin', 'PATCH', `/series/${lastInsertRowid}`, { name: 'Anders' })).body.error, 'not_custom');
});

test('ids and searches for GCD and Comic Vine are checked first', async () => {
  const { body: { id: seriesId } } = await as('admin', 'POST', '/series', { name: 'Ohne Comic Vine' });
  for (const volumeId of ['', 0, -5, '12abc', undefined]) {
    assert.equal((await as('admin', 'POST', `/series/${seriesId}/comicvine`, { volumeId })).status, 400, `volumeId ${volumeId}`);
  }
  for (const gcdId of [0, -3, 'x']) assert.equal((await as('admin', 'POST', '/series/import', { gcdId })).status, 400);
  assert.equal((await as('admin', 'GET', '/search?q=..')).body.error, 'query_too_short');
  assert.equal((await as('admin', 'GET', '/search?q=batman&year=19x')).body.error, 'bad_year');
});
