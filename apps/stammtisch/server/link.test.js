import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A database of its own in a temporary folder (db.js opens DATA_DIR when it's imported)
const dataDir = mkdtempSync(join(tmpdir(), 'stammtisch-link-'));
process.env.DATA_DIR = dataDir;
const store = await import('./db.js');
const { mountLinkApi } = await import('./link.js');
const { createAuth } = await import('./kit/auth.js');
const { createApp, errorHandler, mountAccount } = await import('./kit/http.js');

after(() => {
  store.db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const TOKEN = 'a'.repeat(64);

const anna = store.createFriend({
  name: 'Anna Schmidt', nickname: 'Anni', city: 'Hamburg', address: 'Musterstraße 1\n20095 Hamburg',
  phone: '+49 170 1234567', email: 'anna@example.org', birthday: '1990-11-20', notes: 'secret notes', met_story: 'Uni',
});
const ben = store.createFriend({ name: 'Ben', archived: 1 });

// The app as server.js puts it together: the link API first, then the login for the rest
async function start({ token = TOKEN, proxySecret = '' } = {}) {
  const app = createApp();
  mountLinkApi(app, { token, people: store.linkPeople, today: store.linkToday, calendar: store.linkCalendar });
  mountAccount(app, { auth: createAuth({ users: store.users, cookie: 'stammtisch_session', proxySecret }), users: store.users });
  app.get('/api/friends', (req, res) => res.json(store.listFriends()));
  app.use(errorHandler());
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, headers = {}) => fetch(base + path, { headers });
  return { call, close: () => server.close() };
}

async function withApp(options, fn) {
  const s = await start(options);
  try {
    await fn(s.call);
  } finally {
    s.close();
  }
}

test('without LINK_TOKEN the endpoint is not there', () =>
  withApp({ token: '' }, async (call) => {
    assert.equal((await call('/api/link/people')).status, 404);
    assert.equal((await call('/api/link/people', { authorization: 'Bearer ' })).status, 404);
    assert.equal((await call('/api/link/people', { authorization: `Bearer ${TOKEN}` })).status, 404);
  }));

test('a missing or wrong token gets a 401', () =>
  withApp({}, async (call) => {
    for (const authorization of [undefined, '', 'Bearer', 'Bearer ', `Basic ${TOKEN}`, `Bearer ${TOKEN.slice(1)}`, `Bearer ${TOKEN}x`, `Bearer ${'b'.repeat(64)}`, TOKEN]) {
      const res = await call('/api/link/people', authorization === undefined ? {} : { authorization });
      assert.equal(res.status, 401, `authorization: ${authorization}`);
      assert.deepEqual(await res.json(), { error: 'wrong_token' });
      assert.equal(res.headers.get('www-authenticate'), 'Bearer');
    }
  }));

test('the right token gets all friends, with only the fields Fernweh needs', () =>
  withApp({}, async (call) => {
    const res = await call('/api/link/people', { authorization: `Bearer ${TOKEN}` });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { people, ...rest } = await res.json();
    assert.deepEqual(rest, {});
    assert.equal(people.length, 2);
    for (const p of people) assert.deepEqual(Object.keys(p).sort(), ['address', 'archived', 'city', 'id', 'name', 'nickname', 'updated_at']);
    const a = people.find((p) => p.id === anna);
    assert.deepEqual({ ...a, updated_at: undefined }, {
      id: anna, name: 'Anna Schmidt', nickname: 'Anni', city: 'Hamburg', address: 'Musterstraße 1\n20095 Hamburg', archived: false, updated_at: undefined,
    });
    assert.match(a.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const b = people.find((p) => p.id === ben);
    assert.deepEqual({ name: b.name, nickname: b.nickname, city: b.city, address: b.address, archived: b.archived }, {
      name: 'Ben', nickname: null, city: null, address: null, archived: true,
    });
    // Nothing else of theirs is in the answer
    const body = JSON.stringify(people);
    for (const secret of ['1234567', 'anna@example.org', '1990-11-20', 'secret notes']) assert.ok(!body.includes(secret), secret);
  }));

test('the "Bearer" is case-insensitive', () =>
  withApp({}, async (call) => {
    assert.equal((await call('/api/link/people', { authorization: `bearer ${TOKEN}` })).status, 200);
  }));

test('the link API sits before the login, and the token opens nothing else', () =>
  withApp({}, async (call) => {
    assert.equal((await call('/api/friends', { authorization: `Bearer ${TOKEN}` })).status, 401);
    assert.equal((await call('/api/me', { authorization: `Bearer ${TOKEN}` })).status, 401);
  }));

test('behind Authelia it still answers Fernweh, which has no proxy secret', () =>
  withApp({ proxySecret: 'proxy-secret' }, async (call) => {
    assert.equal((await call('/api/link/people', { authorization: `Bearer ${TOKEN}` })).status, 200);
    assert.equal((await call('/api/link/people')).status, 401);
    assert.equal((await call('/api/friends', { authorization: `Bearer ${TOKEN}` })).status, 403);
  }));

test("Start's overview: plans and birthdays of the next 14 days, 8 each, first names only", () => {
  const carl = store.createFriend({ name: 'Carl Meier', birthday: '2000-11-30' });
  const dora = store.createFriend({ name: 'Dora', birthday: '--12-01' });
  const emil = store.createFriend({ name: 'Emil', birthday: '1980-12-14' });
  store.createFriend({ name: 'Fritz', birthday: '1980-12-15' });
  store.createFriend({ name: 'Gerd', birthday: '1990-12-03', archived: 1 });
  store.createFriend({ name: 'Hanna', birthday: '1990-11-29' });
  const plan = (title, date, time = null, status = 'planned', friends = []) =>
    store.createEvent({ title, date, time, status, place: 'Secret place', notes: 'secret notes' }, friends);
  const evening = plan('Abendessen', '2026-11-30', '19:00', 'planned', [anna, carl]);
  plan('Ganzer Tag', '2026-11-30');
  plan('Letzter Tag', '2026-12-14', '10:00');
  plan('Zu spät', '2026-12-15');
  plan('Gestern', '2026-11-29');
  plan('Schon passiert', '2026-12-01', null, 'done');
  plan('Abgesagt', '2026-12-02', null, 'cancelled');
  plan('Idee', null, null, 'idea');

  const { events, birthdays } = store.linkToday('2026-11-30');
  assert.deepEqual(events.map((e) => e.title), ['Ganzer Tag', 'Abendessen', 'Letzter Tag']);
  assert.deepEqual(events[1], { id: evening, title: 'Abendessen', date: '2026-11-30', time: '19:00', people: ['Anni', 'Carl'], path: `/event/${evening}` });
  assert.deepEqual(birthdays, [
    { id: carl, name: 'Carl Meier', date: '2026-11-30', age: 26, path: `/friend/${carl}` },
    { id: dora, name: 'Dora', date: '2026-12-01', age: null, path: `/friend/${dora}` },
    { id: emil, name: 'Emil', date: '2026-12-14', age: 46, path: `/friend/${emil}` },
  ]);
  // Over the turn of the year
  assert.deepEqual(store.linkToday('2026-12-31').birthdays.map((b) => b.name), []);
  assert.deepEqual(store.linkToday('2027-11-16').birthdays.map((b) => [b.name, b.date, b.age]), [['Anna Schmidt', '2027-11-20', 37], ['Hanna', '2027-11-29', 37], ['Carl Meier', '2027-11-30', 27]]);

  for (let i = 0; i < 10; i++) {
    plan(`Mehr ${i}`, '2026-12-05');
    store.createFriend({ name: `Mehr ${i}`, birthday: '--12-05' });
  }
  const many = store.linkToday('2026-11-30');
  assert.equal(many.events.length, 8);
  assert.equal(many.birthdays.length, 8);
});

test('the overview over HTTP: the right token, only the fields Start shows', () =>
  withApp({}, async (call) => {
    assert.equal((await call('/api/link/today?user=me')).status, 401);
    const res = await call('/api/link/today?user=me', { authorization: `Bearer ${TOKEN}` });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ['birthdays', 'events']);
    for (const e of body.events) assert.deepEqual(Object.keys(e).sort(), ['date', 'id', 'path', 'people', 'time', 'title']);
    for (const b of body.birthdays) assert.deepEqual(Object.keys(b).sort(), ['age', 'date', 'id', 'name', 'path']);
    const text = JSON.stringify(body);
    for (const secret of ['Secret place', 'secret notes', '1234567', 'Musterstraße']) assert.ok(!text.includes(secret), secret);
  }));

test('without LINK_TOKEN the overview is not there either', () =>
  withApp({ token: '' }, async (call) => {
    assert.equal((await call('/api/link/today', { authorization: `Bearer ${TOKEN}` })).status, 404);
  }));

test('Termine gets plans and birthdays in a range, without anything private; a bad range is refused', () =>
  withApp({}, async (call) => {
    const auth = { authorization: `Bearer ${TOKEN}` };
    const body = await (await call('/api/link/calendar?from=2026-11-01&to=2026-12-31', auth)).json();
    const birthday = body.events.find((e) => e.kind === 'birthday' && e.title === 'Anna Schmidt');
    assert.equal(birthday.date, '2026-11-20');
    assert.equal(birthday.age, 36);
    assert.ok(body.events.every((e) => e.date >= '2026-11-01' && e.date <= '2026-12-31'));
    assert.ok(!JSON.stringify(body).includes('secret notes'));
    assert.ok(!body.events.some((e) => e.title === 'Ben'));
    assert.equal((await call('/api/link/calendar?from=2026-12-31&to=2026-11-01', auth)).status, 400);
  }));
