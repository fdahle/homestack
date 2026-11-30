import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from './db.js';
import { friendsAccess, mountLinkApi } from './link.js';
import { createAuth } from './kit/auth.js';
import { createApp, errorHandler, mountAccount } from './kit/http.js';

const TOKEN = 'a'.repeat(64);
const at = '2026-11-21T10:00:00.000Z';

const store = openDatabase(':memory:');
const me = store.users.createUser({ username: 'me', displayName: 'Me', passwordHash: 'x' });
const due = (title, fields) => ({ kind: 'task', id: randomUUID(), patch: { title, note: 'private note', created_at: at, updated_at: at, ...fields } });
store.tasks.sync(me, { changes: [due('Steuer', { due_date: '2026-11-28', priority: 2 }), due('Müll', { due_date: '2026-11-30', due_time: '07:00' }), due('Später', { due_date: '2026-12-03' })] });

// The app as server.js puts it together: the link API first, then the login for the rest
async function withApp({ token = TOKEN } = {}, fn) {
  const app = createApp();
  mountLinkApi(app, { store, token, today: () => '2026-11-30' });
  mountAccount(app, { auth: createAuth({ users: store.users, cookie: 'todo_session' }), users: store.users, protect: ['/api'] });
  app.get('/api/settings', (req, res) => res.json({}));
  app.use(errorHandler());
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn((path, headers = {}) => fetch(base + path, { headers }));
  } finally {
    server.close();
  }
}

const auth = { authorization: `Bearer ${TOKEN}` };

test('without LINK_TOKEN the link routes are not there', () =>
  withApp({ token: '' }, async (call) => {
    assert.equal((await call('/api/link/today?user=me', auth)).status, 404);
    assert.equal((await call('/api/link/tasks?person=1&user=me', auth)).status, 404);
  }));

test('a missing or wrong token gets a 401', () =>
  withApp({}, async (call) => {
    for (const authorization of [undefined, 'Bearer ', `Bearer ${TOKEN}x`, TOKEN]) {
      const res = await call('/api/link/today?user=me', authorization === undefined ? {} : { authorization });
      assert.equal(res.status, 401, `authorization: ${authorization}`);
      assert.deepEqual(await res.json(), { error: 'wrong_token' });
    }
  }));

test("Start gets the day's tasks of the account with that name, with a path and nothing private", () =>
  withApp({}, async (call) => {
    const res = await call('/api/link/today?user=me', auth);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = await res.json();
    assert.deepEqual({ ...body, tasks: undefined }, { user: true, overdue: 1, today: 1, tasks: undefined });
    assert.deepEqual(body.tasks.map((x) => x.title), ['Steuer', 'Müll']);
    for (const x of body.tasks) {
      assert.deepEqual(Object.keys(x).sort(), ['due_date', 'due_time', 'id', 'list', 'path', 'priority', 'title']);
      assert.equal(x.path, `/task/${x.id}`);
    }
    assert.ok(!JSON.stringify(body).includes('private note'));
  }));

test('an unknown account gets empty lists and user: false', () =>
  withApp({}, async (call) => {
    for (const path of ['/api/link/today?user=nobody', '/api/link/today']) {
      assert.deepEqual(await (await call(path, auth)).json(), { user: false, overdue: 0, today: 0, tasks: [] });
    }
  }));

test("Stammtisch's link still answers, and the token opens nothing else", () =>
  withApp({}, async (call) => {
    assert.deepEqual(await (await call('/api/link/tasks?person=1&user=me', auth)).json(), { tasks: [] });
    assert.equal((await call('/api/link/tasks?person=x&user=me', auth)).status, 400);
    assert.equal((await call('/api/settings', auth)).status, 401);
  }));

test('friends from Stammtisch: the admin, and those in PEOPLE_USERS', () => {
  const db = openDatabase(':memory:');
  const first = db.users.createUser({ username: 'felix', displayName: 'Felix', passwordHash: 'x' });
  const anna = db.users.createUser({ username: 'anna', displayName: 'Anna', passwordHash: 'x' });
  const ben = db.users.createUser({ username: 'ben', displayName: 'Ben', passwordHash: 'x' });
  const user = (id) => db.users.getUser(id);

  // No ADMIN_USER account: the oldest account
  let sees = friendsAccess(db, { adminUser: 'admin', peopleUsers: '' });
  assert.deepEqual([first, anna, ben].map((id) => sees(user(id))), [true, false, false]);
  // ADMIN_USER names the account
  sees = friendsAccess(db, { adminUser: 'Anna', peopleUsers: '' });
  assert.deepEqual([first, anna, ben].map((id) => sees(user(id))), [false, true, false]);
  // PEOPLE_USERS lets others see them too
  sees = friendsAccess(db, { adminUser: '', peopleUsers: 'BEN, someone' });
  assert.deepEqual([first, anna, ben].map((id) => sees(user(id))), [true, false, true]);
  assert.equal(sees(null), false);
});
