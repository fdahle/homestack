import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from './db.js';
import { mountLinkApi } from './link.js';
import { createAuth } from './kit/auth.js';
import { createApp, errorHandler, mountAccount } from './kit/http.js';

const TOKEN = 'a'.repeat(64);
const at = '2026-11-21T10:00:00.000Z';

const store = openDatabase(':memory:');
store.users.createUser({ username: 'me', displayName: 'Me', passwordHash: 'x' });
const due = (title, fields) => ({ kind: 'task', id: randomUUID(), patch: { title, note: 'private note', created_at: at, updated_at: at, ...fields } });
store.tasks.sync({ changes: [due('Steuer', { deadline: '2026-11-28', priority: 2 }), due('Müll', { due_date: '2026-11-30', due_time: '07:00' }), due('Später', { due_date: '2026-12-03' })] });

// The app as server.js puts it together: the link API first, then the login for the rest
async function withApp({ token = TOKEN, people } = {}, fn) {
  const app = createApp();
  mountLinkApi(app, { store, token, today: () => '2026-11-30', ...(people && { people }) });
  mountAccount(app, { auth: createAuth({ users: store.users, cookie: 'todo_session' }), users: store.users, protect: ['/api'] });
  app.get('/api/settings', (req, res) => res.json({}));
  app.use(errorHandler());
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const call = (path, headers = {}) => fetch(base + path, { headers });
    call.post = async (path, body) => {
      const res = await fetch(base + path, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: res.status, body: await res.json() };
    };
    await fn(call);
  } finally {
    server.close();
  }
}

const auth = { authorization: `Bearer ${TOKEN}` };

test('without LINK_TOKEN the link routes are not there', () =>
  withApp({ token: '' }, async (call) => {
    assert.equal((await call('/api/link/today', auth)).status, 404);
    assert.equal((await call('/api/link/tasks?person=1', auth)).status, 404);
  }));

test('a missing or wrong token gets a 401', () =>
  withApp({}, async (call) => {
    for (const authorization of [undefined, 'Bearer ', `Bearer ${TOKEN}x`, TOKEN]) {
      const res = await call('/api/link/today', authorization === undefined ? {} : { authorization });
      assert.equal(res.status, 401, `authorization: ${authorization}`);
      assert.deepEqual(await res.json(), { error: 'wrong_token' });
    }
  }));

test("Start gets the day's tasks with a path and nothing private (?user= is ignored)", () =>
  withApp({}, async (call) => {
    for (const path of ['/api/link/today', '/api/link/today?user=anyone']) {
      const res = await call(path, auth);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = await res.json();
      assert.deepEqual({ ...body, tasks: undefined }, { user: true, overdue: 1, today: 1, tasks: undefined, areas: [], area: null });
      assert.deepEqual(body.tasks.map((x) => [x.title, x.overdue]), [['Steuer', true], ['Müll', false]]);
      for (const x of body.tasks) {
        assert.deepEqual(Object.keys(x).sort(), ['deadline', 'due_date', 'due_time', 'id', 'list', 'overdue', 'path', 'priority', 'title']);
        assert.equal(x.path, `/task/${x.id}`);
      }
      assert.ok(!JSON.stringify(body).includes('private note'));
    }
  }));

test("Contacts' link answers, and the token opens nothing else", () =>
  withApp({}, async (call) => {
    assert.deepEqual(await (await call('/api/link/tasks?person=1', auth)).json(), { tasks: [] });
    assert.equal((await call('/api/link/tasks?person=x', auth)).status, 400);
    assert.equal((await call('/api/settings', auth)).status, 401);
  }));

// An area "Arbeit" with one list, and a task in it (devices make these; here through sync)
const work = randomUUID();
const home = randomUUID();
// (the tests after this one use it too)
test('with ?area= Start gets only that area\'s tasks; an unknown area is named and all come', () =>
  withApp({}, async (call) => {
    store.tasks.sync({
      changes: [
        { kind: 'list', id: work, patch: { name: 'Büro', position: 1, created_at: at, updated_at: at } },
        { kind: 'list', id: home, patch: { name: 'Haushalt', position: 2, created_at: at, updated_at: at } },
        { kind: 'area', id: randomUUID(), patch: { name: 'Arbeit', members: [work], created_at: at, updated_at: at } },
        due('Bericht', { due_date: '2026-11-30', list_id: work }),
      ],
    });

    const body = await (await call('/api/link/today?area=arbeit', auth)).json();
    assert.deepEqual(body.tasks.map((x) => x.title), ['Bericht']);
    assert.equal(body.area, 'Arbeit');
    assert.deepEqual(body.areas, ['Arbeit']);
    assert.equal(body.overdue + body.today, 1);
    const other = await (await call('/api/link/today?area=Garten', auth)).json();
    assert.equal(other.area, null);
    assert.equal(other.area_missing, 'Garten');
    assert.ok(other.tasks.length >= 3);
  }));

test('Start adds a task from one line, into the area\'s first list unless it names one', () =>
  withApp({}, async (call) => {
    const a = await call.post('/api/link/task', { text: 'Folien machen morgen 9 Uhr !!', area: 'Arbeit' });
    assert.equal(a.status, 200);
    assert.deepEqual(a.body.added, { title: 'Folien machen', due_date: '2026-12-01', due_time: '09:00', list: 'Büro' });
    const b = await call.post('/api/link/task', { text: 'Fenster putzen #Haushalt', area: 'Arbeit' });
    assert.deepEqual(b.body.added, { title: 'Fenster putzen', due_date: null, due_time: null, list: 'Haushalt' });
    const c = await call.post('/api/link/task', { text: 'Pflanzen gießen heute' });
    assert.equal(c.body.added.list, null);
    assert.ok(c.body.tasks.some((x) => x.title === 'Pflanzen gießen'));
    for (const text of ['', '   ', 'x'.repeat(501), 42]) assert.equal((await call.post('/api/link/task', { text })).body.error, 'bad_text');
  }));

test('Start ticks a task off and takes it back; a repeating one moves on and leaves a done copy', () =>
  withApp({}, async (call) => {
    const one = (await (await call('/api/link/today', auth)).json()).tasks.find((x) => x.title === 'Steuer');
    const done = await call.post('/api/link/done', { id: one.id });
    assert.deepEqual(done.body.undo, { id: one.id });
    assert.ok(!done.body.tasks.some((x) => x.id === one.id));
    assert.equal((await call.post('/api/link/done', { id: one.id })).body.error, 'bad_task');
    const back = await call.post('/api/link/undo', { undo: done.body.undo });
    assert.ok(back.body.tasks.some((x) => x.id === one.id));

    const id = randomUUID();
    store.tasks.sync({ changes: [{ kind: 'task', id, patch: { title: 'Müll raus', due_date: '2026-11-30', deadline: '2026-12-02', wait_until: '2026-11-29', repeat: { unit: 'day', every: 1, from: 'due' }, subtasks: [{ id: 's1', title: 'Gelb', done: true }], created_at: at, updated_at: at } }] });
    const moved = await call.post('/api/link/done', { id });
    assert.equal(store.tasks.liveTask(id).due_date, '2026-12-01');
    assert.equal(store.tasks.liveTask(id).deadline, '2026-12-03');
    assert.equal(store.tasks.liveTask(id).wait_until, null);
    assert.equal(store.tasks.liveTask(id).subtasks[0].done, false);
    const copy = store.tasks.liveTask(moved.body.undo.copy);
    assert.equal(copy.title, 'Müll raus');
    assert.ok(copy.done_at);
    assert.equal(copy.repeat, null);
    await call.post('/api/link/undo', { undo: moved.body.undo });
    assert.equal(store.tasks.liveTask(id).due_date, '2026-11-30');
    assert.equal(store.tasks.liveTask(id).deadline, '2026-12-02');
    assert.equal(store.tasks.liveTask(id).wait_until, '2026-11-29');
    assert.equal(store.tasks.liveTask(id).subtasks[0].done, true);
    assert.equal(store.tasks.liveTask(moved.body.undo.copy), null);
    assert.equal((await call.post('/api/link/done', { id: 'nope' })).body.error, 'bad_task');
  }));

test('Calendar gets the open tasks due in a range; a bad range is refused', () =>
  withApp({}, async (call) => {
    const body = await (await call('/api/link/calendar?from=2026-11-28&to=2026-11-30', auth)).json();
    assert.ok(body.events.some((e) => e.title === 'Müll' && e.time === '07:00' && e.date === '2026-11-30'));
    // Without a reminder: on its deadline
    assert.ok(body.events.some((e) => e.title === 'Steuer' && e.time === null && e.date === '2026-11-28'));
    assert.ok(body.events.every((e) => e.date >= '2026-11-28' && e.date <= '2026-11-30' && e.path === `/task/${e.id}`));
    const work = await (await call('/api/link/calendar?from=2026-11-01&to=2026-12-31&area=Arbeit', auth)).json();
    assert.ok(work.events.length && work.events.every((e) => e.detail === 'Büro'));
    for (const q of ['', '?from=2026-11-30&to=2026-11-01', '?from=2026-01-01&to=2026-12-31', '?from=x&to=y']) {
      assert.equal((await call(`/api/link/calendar${q}`, auth)).status, 400, q);
    }
  }));

test('Start adds a gift task about a friend, due on a set day, and not twice', () =>
  withApp({}, async (call) => {
    const body = { text: 'Geschenk für Anna', due_date: '2026-12-17', people: [{ id: 7, name: 'Anna Schmidt' }] };
    const a = await call.post('/api/link/task', body);
    assert.deepEqual(a.body.added, { title: 'Geschenk für Anna', due_date: '2026-12-17', due_time: null, list: null });
    assert.deepEqual(store.tasks.tasksAbout(7).map((x) => x.title), ['Geschenk für Anna']);
    const again = await call.post('/api/link/task', body);
    assert.equal(again.body.added.existing, true);
    assert.equal(store.tasks.tasksAbout(7).length, 1);
    assert.equal((await call.post('/api/link/task', { ...body, due_date: '2026-02-31' })).body.error, 'bad_due_date');
    assert.equal((await call.post('/api/link/task', { ...body, people: [{ id: 'x' }] })).body.error, 'bad_people');
  }));

test('"@Anna" in a line from Start links her from Contacts; nobody asked without an @', async () => {
  let asked = 0;
  const people = async () => {
    asked++;
    return [{ id: 7, name: 'Anna Schmidt', nickname: null, archived: false }, { id: 8, name: 'Ben', archived: true }];
  };
  await withApp({ people }, async (call) => {
    const a = await call.post('/api/link/task', { text: 'Buch zurück an @Anna' });
    assert.equal(a.body.added.title, 'Buch zurück an Anna');
    assert.ok(store.tasks.tasksAbout(7).some((x) => x.title === 'Buch zurück an Anna'));
    const b = await call.post('/api/link/task', { text: 'Fragen @Ben' });
    assert.equal(b.body.added.title, 'Fragen @Ben');
    await call.post('/api/link/task', { text: 'Ohne jemanden' });
    assert.equal(asked, 2);
  });
});

test('a gift without anyone to link (Stammbaum) is made once per day too', () =>
  withApp({}, async (call) => {
    const body = { text: 'Geschenk für Oma', due_date: '2026-12-20' };
    assert.equal((await call.post('/api/link/task', body)).body.added.existing, undefined);
    assert.equal((await call.post('/api/link/task', body)).body.added.existing, true);
    assert.equal((await call.post('/api/link/task', { ...body, due_date: '2027-12-20' })).body.added.existing, undefined);
  }));

test("Start's search in work mode: only the area's tasks", () =>
  withApp({}, async (call) => {
    store.tasks.sync({ changes: [due('Quartalsbericht Büro', { list_id: work }), due('Quartalsbericht privat', {})] });
    const all = await (await call('/api/link/search?q=quartalsbericht', auth)).json();
    assert.equal(all.hits.length, 2);
    const atWork = await (await call('/api/link/search?q=quartalsbericht&area=Arbeit', auth)).json();
    assert.deepEqual(atWork.hits.map((h) => h.title), ['Quartalsbericht Büro']);
  }));

test("Start's search: title starts before a word, before inside, before the note; done ones last", () =>
  withApp({}, async (call) => {
    const done = '2026-11-25T10:00:00.000Z';
    store.tasks.sync({
      changes: [
        due('Straßenfest planen', { list_id: home, due_date: '2026-12-04' }),
        due('Großes Fest', {}),
        due('Festtag', { done_at: done }),
        due('Einkaufen', { note: 'für das Fest am Samstag' }),
        due('Fest im Garten', {}),
      ],
    });
    const res = await call('/api/link/search?q=FEST', auth);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = await res.json();
    assert.deepEqual(body.hits.map((x) => x.title), ['Fest im Garten', 'Großes Fest', 'Straßenfest planen', 'Einkaufen', 'Festtag']);
    assert.equal(body.more, 0);
    for (const x of body.hits) {
      assert.deepEqual(Object.keys(x).sort(), ['detail', 'id', 'path', 'title']);
      assert.equal(x.path, `/task/${x.id}`);
    }
    assert.equal(body.hits[2].detail, 'Haushalt · 2026-12-04');
    assert.equal(body.hits[4].detail, 'erledigt');
    assert.ok(!JSON.stringify(body).includes('Samstag') && !JSON.stringify(body).includes('private note'));
  }));

test("Start's search ignores case, accents and umlauts, shows 6 and counts the rest, and needs 2 to 100 characters", () =>
  withApp({}, async (call) => {
    const titles = async (q) => (await (await call(`/api/link/search?q=${encodeURIComponent(q)}`, auth)).json()).hits.map((x) => x.title);
    assert.deepEqual(await titles('strasse'), ['Straßenfest planen']);
    assert.ok((await titles('mull')).includes('Müll'));
    assert.ok((await titles('  MÜLL ')).includes('Müll'));
    store.tasks.sync({ changes: Array.from({ length: 8 }, (_, i) => due(`Kerze ${i + 1}`, {})) });
    const body = await (await call('/api/link/search?q=kerze', auth)).json();
    assert.equal(body.hits.length, 6);
    assert.equal(body.more, 2);
    assert.equal(new Set(body.hits.map((x) => x.id)).size, 6);
    assert.deepEqual((await (await call('/api/link/search?q=zzzz', auth)).json()), { hits: [], more: 0 });
    for (const q of ['', '?q=', '?q=a', '?q=%20a%20', `?q=${'x'.repeat(101)}`]) {
      const res = await call(`/api/link/search${q}`, auth);
      assert.equal(res.status, 400, q);
      assert.deepEqual(await res.json(), { error: 'bad_query' });
    }
    assert.equal((await call('/api/link/search?q=kerze')).status, 401);
  }));
