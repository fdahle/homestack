// Copied from kit/server/auth.test.js by kit/sync.mjs. Change it there, not here.
// Runs in each app as server/kit/auth.test.js (npm test), where express is installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAuth, hashPassword } from './auth.js';
import { createApp, mountAccount, pagePolicy, serveFrontend } from './http.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createUserStore } from './users.js';

async function start({ proxySecret = '', proxyUsers = '' } = {}) {
  const users = createUserStore(new DatabaseSync(':memory:'));
  users.createUser({ username: 'felix', displayName: 'Felix', passwordHash: await hashPassword('correct horse') });
  const auth = createAuth({ users, cookie: 'test_session', proxySecret, proxyUsers });
  const app = createApp();
  mountAccount(app, { auth, users });
  app.get('/api/thing', (req, res) => res.json({ user: req.user.username }));
  app.post('/api/thing', (req, res) => res.json({ ok: true }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, { method = 'GET', body, cookie, headers = {} } = {}) => fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { users, call, close: () => server.close() };
}

const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0];

test('health check answers without a login', async () => {
  const s = await start();
  try {
    const res = await s.call('/healthz');
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'ok');
  } finally {
    s.close();
  }
});

test('own accounts: login, session, logout everywhere', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('/api/thing')).status, 401);
    assert.equal((await s.call('/api/login', { method: 'POST', body: { username: 'felix', password: 'wrong' } })).status, 401);
    const ok = await s.call('/api/login', { method: 'POST', body: { username: 'FELIX', password: 'correct horse' } });
    assert.equal(ok.status, 200);
    const cookie = cookieOf(ok);
    assert.deepEqual(await (await s.call('/api/thing', { cookie })).json(), { user: 'felix' });
    const me = await (await s.call('/api/me', { cookie })).json();
    assert.equal(me.password_hash, undefined);
    assert.equal((await s.call('/api/logout', { method: 'POST', cookie })).status, 200);
    assert.equal((await s.call('/api/thing', { cookie })).status, 401);
  } finally {
    s.close();
  }
});

test('changing the password ends other sessions but keeps this one', async () => {
  const s = await start();
  try {
    const login = () => s.call('/api/login', { method: 'POST', body: { username: 'felix', password: 'correct horse' } }).then(cookieOf);
    const phone = await login();
    const laptop = await login();
    const res = await s.call('/api/me', { method: 'PATCH', cookie: laptop, body: { currentPassword: 'correct horse', newPassword: 'battery staple' } });
    assert.equal(res.status, 200);
    assert.equal((await s.call('/api/thing', { cookie: phone })).status, 401);
    assert.equal((await s.call('/api/thing', { cookie: cookieOf(res) })).status, 200);
  } finally {
    s.close();
  }
});

test('behind a proxy: only with the secret, new users get an account', async () => {
  const s = await start({ proxySecret: 's3cret', proxyUsers: '*' });
  try {
    assert.equal((await s.call('/api/thing', { headers: { 'remote-user': 'felix' } })).status, 403);
    assert.equal((await s.call('/api/thing', { headers: { 'remote-user': 'felix', 'x-auth-proxy-secret': 'nope' } })).status, 403);
    const res = await s.call('/api/thing', { headers: { 'remote-user': 'oma', 'x-auth-proxy-secret': 's3cret' } });
    assert.deepEqual(await res.json(), { user: 'oma' });
    assert.ok(s.users.getUserByName('oma'));
    const me = await (await s.call('/api/me', { headers: { 'remote-user': 'felix', 'x-auth-proxy-secret': 's3cret' } })).json();
    assert.equal(me.via_proxy, true);
    assert.equal((await s.call('/api/login', { method: 'POST', body: { username: 'felix', password: 'correct horse' } })).status, 400);
  } finally {
    s.close();
  }
});

test('behind a proxy with AUTH_PROXY_USERS: only the names listed', async () => {
  const s = await start({ proxySecret: 's3cret', proxyUsers: 'Felix, anna' });
  try {
    const as = (name) => s.call('/api/thing', { headers: { 'remote-user': name, 'x-auth-proxy-secret': 's3cret' } });
    assert.equal((await as('felix')).status, 200);
    assert.equal((await as('ANNA')).status, 200);
    assert.equal((await as('oma')).status, 403);
    assert.equal(s.users.getUserByName('oma'), undefined);
  } finally {
    s.close();
  }
});

test('behind a proxy with AUTH_PROXY_USERS empty: nobody, not everyone', async () => {
  const s = await start({ proxySecret: 's3cret', proxyUsers: '' });
  const error = console.error;
  console.error = () => {};
  try {
    const res = await s.call('/api/thing', { headers: { 'remote-user': 'felix', 'x-auth-proxy-secret': 's3cret' } });
    assert.equal(res.status, 403);
    assert.equal(s.users.getUserByName('oma'), undefined);
  } finally {
    console.error = error;
    s.close();
  }
});

test('login attempts from one IPv6 /64 count together', async () => {
  const { clientKey } = await import('./auth.js');
  assert.equal(clientKey('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
  assert.equal(clientKey('2001:db8:1:2:bbbb:cccc:dddd:eeee'), '2001:db8:1:2::/64');
  assert.equal(clientKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(clientKey('::ffff:192.0.2.7'), '192.0.2.7');
  assert.equal(clientKey('192.0.2.7'), '192.0.2.7');
});

test('the page comes with a Content-Security-Policy that runs only the app’s own scripts', async () => {
  assert.match(pagePolicy(), /script-src 'self';/);
  assert.match(pagePolicy(), /object-src 'none'/);
  assert.match(pagePolicy({ 'script-src': "'wasm-unsafe-eval'" }), /script-src 'self' 'wasm-unsafe-eval';/);
  const dist = mkdtempSync(join(tmpdir(), 'kit-dist-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html>');
  const app = createApp();
  serveFrontend(app, dist);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const path of ['/', '/some/page', '/index.html']) {
      const res = await fetch(base + path);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-security-policy'), pagePolicy(), path);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    }
  } finally {
    server.close();
    rmSync(dist, { recursive: true, force: true });
  }
});

test('changes only from the app itself, not from another site or subdomain', async () => {
  const s = await start();
  try {
    const cookie = cookieOf(await s.call('/api/login', { method: 'POST', body: { username: 'felix', password: 'correct horse' } }));
    const post = (headers) => s.call('/api/thing', { method: 'POST', cookie, headers });
    assert.equal((await post({ 'sec-fetch-site': 'same-site' })).status, 403);
    assert.equal((await post({ 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await post({ origin: 'https://evil.example.com' })).status, 403);
    assert.equal((await post({ origin: 'null' })).status, 403);
    assert.equal((await post({ 'sec-fetch-site': 'same-origin' })).status, 200);
    const host = new URL((await s.call('/healthz')).url).host;
    assert.equal((await post({ origin: `http://${host}` })).status, 200);
    assert.equal((await post({})).status, 200); // no browser: curl, another server
    // Reading stays open to links from elsewhere
    assert.equal((await s.call('/api/thing', { cookie, headers: { 'sec-fetch-site': 'cross-site' } })).status, 200);
  } finally {
    s.close();
  }
});

test('an old hash of the app’s own (verifyLegacy) works once, then is stored the kit’s way', async () => {
  const users = createUserStore(new DatabaseSync(':memory:'));
  users.createUser({ username: 'owner', displayName: 'Owner', passwordHash: 'legacy:old secret' });
  const verifyLegacy = async (password, stored) => stored === `legacy:${password}`;
  const auth = createAuth({ users, cookie: 'test_session', verifyLegacy });
  assert.equal(await auth.login('owner', 'wrong', '1.1.1.1'), null);
  const user = await auth.login('owner', 'old secret', '1.1.1.1');
  assert.ok(user.password_hash.startsWith('scrypt$'));
  assert.ok(await auth.checkPassword(user, 'old secret'));
  // Without verifyLegacy, a hash that isn't the kit's never matches
  const strict = createAuth({ users, cookie: 'test_session' });
  users.updateUser(user.id, { passwordHash: 'legacy:x' });
  assert.equal(await strict.login('owner', 'x', '1.1.1.1'), null);
});

test('proxy settings given as functions are read on every request', async () => {
  const users = createUserStore(new DatabaseSync(':memory:'));
  let secret = '';
  const auth = createAuth({ users, cookie: 'test_session', proxySecret: () => secret, proxyUsers: () => 'felix' });
  const app = createApp();
  mountAccount(app, { auth, users });
  app.get('/api/thing', (req, res) => res.json({ user: req.user.username }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/thing`;
    const headers = { 'remote-user': 'felix', 'x-auth-proxy-secret': 'abc' };
    assert.equal((await fetch(url, { headers })).status, 401);
    assert.equal(auth.viaProxy, false);
    secret = 'abc';
    assert.equal(auth.viaProxy, true);
    assert.equal((await fetch(url, { headers })).status, 200);
    assert.equal((await fetch(url, { headers: { ...headers, 'remote-user': 'oma' } })).status, 403);
  } finally {
    server.close();
  }
});

test('behind a proxy: the first visit’s requests at once make one account, not a 500', async () => {
  const s = await start({ proxySecret: 's3cret', proxyUsers: '*' });
  try {
    const headers = { 'remote-user': 'anna', 'x-auth-proxy-secret': 's3cret' };
    const answers = await Promise.all(Array.from({ length: 5 }, () => s.call('/api/thing', { headers })));
    assert.deepEqual(answers.map((r) => r.status), [200, 200, 200, 200, 200]);
    assert.equal(s.users.countUsers(), 2);
  } finally {
    s.close();
  }
});

test('passwords: only text, and not too long for scrypt', async () => {
  const s = await start();
  try {
    const login = (body) => s.call('/api/login', { method: 'POST', body });
    assert.equal((await login({ username: 'felix', password: { a: 1 } })).status, 400);
    assert.equal((await login({ username: ['felix'], password: 'correct horse' })).status, 400);
    const long = await login({ username: 'felix', password: 'x'.repeat(1025) });
    assert.equal(long.status, 400);
    assert.equal((await long.json()).error, 'password_too_long');
    const cookie = cookieOf(await login({ username: 'felix', password: 'correct horse' }));
    const change = (body) => s.call('/api/me', { method: 'PATCH', cookie, body: { currentPassword: 'correct horse', ...body } });
    // {} would have passed as "[object Object]"
    assert.equal((await change({ newPassword: {} })).status, 400);
    assert.equal((await change({ newPassword: 12345678 })).status, 400);
    assert.equal((await (await change({ newPassword: 'y'.repeat(1025) })).json()).error, 'password_too_long');
    assert.equal((await change({ currentPassword: { a: 1 }, newPassword: 'battery staple' })).status, 400);
    assert.equal((await change({ displayName: { a: 1 } })).status, 400);
    assert.equal((await s.call('/api/thing', { cookie })).status, 200, 'still the old password');
    assert.equal((await change({ newPassword: 'z'.repeat(1024) })).status, 200);
  } finally {
    s.close();
  }
});

test('shared HOMESTACK_AUTH_PROXY_* fallbacks work, and per-app AUTH_PROXY_* overrides them', async () => {
  const prev = {
    s: process.env.AUTH_PROXY_SECRET,
    u: process.env.AUTH_PROXY_USERS,
    hs: process.env.HOMESTACK_AUTH_PROXY_SECRET,
    hu: process.env.HOMESTACK_AUTH_PROXY_USERS,
  };
  delete process.env.AUTH_PROXY_SECRET;
  delete process.env.AUTH_PROXY_USERS;
  process.env.HOMESTACK_AUTH_PROXY_SECRET = 'shared-secret';
  process.env.HOMESTACK_AUTH_PROXY_USERS = 'felix';
  const users = createUserStore(new DatabaseSync(':memory:'));
  const auth = createAuth({ users, cookie: 'test_session' });
  const app = createApp();
  mountAccount(app, { auth, users });
  app.get('/api/thing', (req, res) => res.json({ user: req.user.username }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/thing`;
    assert.equal(auth.viaProxy, true);
    assert.equal((await fetch(url, { headers: { 'remote-user': 'felix', 'x-auth-proxy-secret': 'shared-secret' } })).status, 200);
    assert.equal((await fetch(url, { headers: { 'remote-user': 'papa', 'x-auth-proxy-secret': 'shared-secret' } })).status, 403);
    // An app's own AUTH_PROXY_USERS overrides the shared one (e.g. a second Stapel instance)
    process.env.AUTH_PROXY_USERS = 'papa';
    assert.equal((await fetch(url, { headers: { 'remote-user': 'papa', 'x-auth-proxy-secret': 'shared-secret' } })).status, 200);
    assert.equal((await fetch(url, { headers: { 'remote-user': 'felix', 'x-auth-proxy-secret': 'shared-secret' } })).status, 403);
  } finally {
    server.close();
    for (const [k, v] of [['AUTH_PROXY_SECRET', prev.s], ['AUTH_PROXY_USERS', prev.u], ['HOMESTACK_AUTH_PROXY_SECRET', prev.hs], ['HOMESTACK_AUTH_PROXY_USERS', prev.hu]]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
