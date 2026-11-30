// Server checks: single-owner library, GCD edit guards, input validation, and migrating
// an older database that kept per-account user_series / user_issues tables.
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
  // Seed a legacy multi-user schema to verify startup migrates the owner's marks cleanly
  const db = new DatabaseSync(join(dataDir, 'stapel.db'));
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'de', is_admin INTEGER NOT NULL DEFAULT 0, session_version INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE series (id INTEGER PRIMARY KEY, gcd_id INTEGER UNIQUE, name TEXT NOT NULL, year_began INTEGER, year_ended INTEGER, publisher_gcd_id INTEGER, publisher_name TEXT, language TEXT, country TEXT, format TEXT, notes TEXT, synced_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE issues (id INTEGER PRIMARY KEY, series_id INTEGER NOT NULL, gcd_id INTEGER UNIQUE, position INTEGER NOT NULL, number TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', variant TEXT NOT NULL DEFAULT '', is_variant INTEGER NOT NULL DEFAULT 0, key_date TEXT, price TEXT, page_count INTEGER, isbn TEXT, barcode TEXT, credits TEXT, cover_url TEXT, cover_file TEXT, details_at TEXT, details_failed INTEGER NOT NULL DEFAULT 0, user_fields TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
    CREATE TABLE user_series (user_id INTEGER NOT NULL, series_id INTEGER NOT NULL, added_at TEXT NOT NULL, PRIMARY KEY (user_id, series_id));
    CREATE TABLE user_issues (user_id INTEGER NOT NULL, issue_id INTEGER NOT NULL, owned_at TEXT, read_at TEXT, wanted_at TEXT, rating INTEGER, notes TEXT, PRIMARY KEY (user_id, issue_id));
    INSERT INTO users (id, username, display_name, password_hash, is_admin, created_at) VALUES (1, 'felix', 'Felix', 'x', 1, '2026-01-01'), (2, 'anna', 'Anna', 'x', 0, '2026-01-02');
    INSERT INTO series (id, name, created_at) VALUES (10, 'Legacy Serie', '2026-01-01');
    INSERT INTO issues (id, series_id, position, number, title, created_at) VALUES (100, 10, 1, '1', 'Band 1', '2026-01-01');
    INSERT INTO user_series (user_id, series_id, added_at) VALUES (1, 10, '2026-01-05T00:00:00Z');
    INSERT INTO user_issues (user_id, issue_id, owned_at, rating, notes) VALUES (1, 100, '2026-01-06T00:00:00Z', 5, 'Meins'), (2, 100, '2026-01-07T00:00:00Z', 2, 'Annas');
  `);
  db.close();

  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('./server.js', import.meta.url))], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, AUTH_PROXY_SECRET: 'test-secret', AUTH_PROXY_USERS: 'felix', ADMIN_USER: 'felix', COMICVINE_API_KEY: '' },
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

async function call(method, path, body, { user = 'felix', raw } = {}) {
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

test('legacy user_series/user_issues rows migrate to the single library and drop the old tables', async () => {
  const { status, body } = await call('GET', '/series/10');
  assert.equal(status, 200);
  assert.equal(body.collected, true);
  assert.equal(body.issues[0].owned_at, '2026-01-06T00:00:00Z');
  assert.equal(body.issues[0].rating, 5);
  assert.equal(body.issues[0].notes, 'Meins');
  const issueRes = await call('GET', '/issues/100');
  assert.equal(issueRes.body.others, undefined);
  // AUTH_PROXY_USERS keeps anyone else out
  assert.equal((await call('GET', '/collection', undefined, { user: 'anna' })).status, 403);
  // Multi-user endpoints are gone
  assert.equal((await call('GET', '/users')).status, 404);
});

test('custom series and issues can be created, marked, edited and deleted', async () => {
  const { body: { id: seriesId } } = await call('POST', '/series', { name: 'Testserie', issues: '1-3' });
  const { body: { issues } } = await call('GET', `/series/${seriesId}`);
  const [one] = issues;
  assert.equal((await call('POST', '/status', { ids: [one.id], owned: true })).status, 200);
  assert.equal((await call('PATCH', `/issues/${one.id}`, { title: 'Eins' })).status, 200);
  assert.equal((await call('PATCH', `/series/${seriesId}`, { name: 'Testserie 2' })).status, 200);
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  assert.equal((await call('PUT', `/issues/${one.id}/cover`, undefined, { raw: png })).status, 200);
  assert.equal((await call('POST', `/issues/${one.id}/code`, { code: '9783551796127' })).status, 200);
  const updated = (await call('GET', `/issues/${one.id}`)).body.issue;
  assert.equal(updated.title, 'Eins');
  assert.equal(updated.isbn, '9783551796127');
  assert.equal((await call('DELETE', `/series/${seriesId}`)).status, 200);
});

test('a GCD series is not edited by hand', async () => {
  const db = new DatabaseSync(join(dataDir, 'stapel.db'));
  const { lastInsertRowid } = db.prepare("INSERT INTO series (gcd_id, name, created_at) VALUES (4711, 'Aus GCD', '2026-01-01')").run();
  db.close();
  assert.equal((await call('PATCH', `/series/${lastInsertRowid}`, { name: 'Anders' })).body.error, 'not_custom');
});

test('ids and searches for GCD and Comic Vine are checked first', async () => {
  const { body: { id: seriesId } } = await call('POST', '/series', { name: 'Ohne Comic Vine' });
  for (const volumeId of ['', 0, -5, '12abc', undefined]) {
    assert.equal((await call('POST', `/series/${seriesId}/comicvine`, { volumeId })).status, 400, `volumeId ${volumeId}`);
  }
  for (const gcdId of [0, -3, 'x']) assert.equal((await call('POST', '/series/import', { gcdId })).status, 400);
  assert.equal((await call('GET', '/search?q=..')).body.error, 'query_too_short');
  assert.equal((await call('GET', '/search?q=batman&year=19x')).body.error, 'bad_year');
});
