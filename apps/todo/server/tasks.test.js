import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localDate, MAX_DEVICES, openDatabase } from './db.js';
import { buildCalendar } from './ics.js';
import { createReminders, isValidPushEndpoint } from './reminders.js';
import { cleanRepeat, cleanTaskPatch } from './tasks.js';

function setup() {
  const store = openDatabase(':memory:');
  store.users.createUser({ username: 'me', displayName: 'Me', passwordHash: 'x' });
  return { store };
}

const at = '2026-11-21T10:00:00.000Z';
const task = (id, fields = {}) => ({ kind: 'task', id, patch: { title: 'Task', created_at: at, updated_at: at, ...fields } });

test('a task written offline arrives with its subtasks, and comes back', () => {
  const { store } = setup();
  const id = randomUUID();
  const r = store.tasks.sync({ since: 0, changes: [task(id, { title: 'Umzug', priority: 3, subtasks: [{ id: 'a', title: 'Kartons', done: false }], due_date: '2026-11-22' })] });
  assert.equal(r.items.task.length, 1);
  assert.equal(r.items.task[0].priority, 3);
  assert.deepEqual(r.items.task[0].subtasks, [{ id: 'a', title: 'Kartons', done: false }]);
  assert.equal(r.items.task[0].remind, true);
  assert.deepEqual(r.rejected, []);
});

test('the latest change per field wins, since only returns what changed', () => {
  const { store } = setup();
  const id = randomUUID();
  const list = randomUUID();
  const first = store.tasks.sync({ changes: [task(id), { kind: 'list', id: list, patch: { name: 'Haushalt', position: 1 } }] });
  assert.equal(first.items.list[0].name, 'Haushalt');
  store.tasks.sync({ changes: [{ kind: 'task', id, patch: { title: 'Neu' } }] });
  const later = store.tasks.sync({ since: first.seq, changes: [{ kind: 'task', id, patch: { done_at: at, list_id: list } }] });
  assert.deepEqual(later.items.list, []);
  assert.equal(later.items.task[0].title, 'Neu');
  assert.equal(later.items.task[0].done_at, at);
  assert.equal(later.items.task[0].list_id, list);
});

test('bad changes are rejected one by one', () => {
  const { store } = setup();
  const good = randomUUID();
  const r = store.tasks.sync({
    changes: [task(good), { kind: 'task', id: randomUUID(), patch: { due_date: '2026-13-01' } }, { kind: 'nope', id: randomUUID(), patch: {} }, { kind: 'list', id: randomUUID(), patch: { name: '  ' } }],
  });
  assert.deepEqual(r.items.task.map((t) => t.id), [good]);
  assert.deepEqual(r.rejected.map((x) => x.error), ['bad_due_date', 'bad_kind', 'bad_name']);
});

test('the export has the lists, tasks and areas, not the trash', () => {
  const { store } = setup();
  const [keep, gone, list] = [randomUUID(), randomUUID(), randomUUID()];
  store.tasks.sync({ changes: [task(keep, { subtasks: [{ id: 'a', title: 'Teil', done: true }] }), task(gone), { kind: 'list', id: list, patch: { name: 'Haushalt' } }] });
  store.tasks.sync({ changes: [{ kind: 'task', id: gone, patch: { deleted_at: at } }] });
  const out = store.tasks.exportAll();
  assert.deepEqual(out.tasks.map((t) => t.id), [keep]);
  assert.deepEqual(out.tasks[0].subtasks, [{ id: 'a', title: 'Teil', done: true }]);
  assert.deepEqual(out.lists.map((l) => l.name), ['Haushalt']);
  assert.deepEqual(out.areas, []);
});

test('deleted tasks go for good after the trash days', () => {
  const { store } = setup();
  const old = randomUUID();
  const recent = randomUUID();
  store.tasks.sync({ changes: [task(old, { deleted_at: '2026-01-01T00:00:00Z' }), task(recent, { deleted_at: new Date().toISOString() })] });
  store.tasks.emptyOldTrash(7);
  const all = store.tasks.sync({ since: 0 }).items.task;
  assert.equal(all.find((t) => t.id === old).purged, true);
  assert.equal(all.find((t) => t.id === recent).purged, undefined);
});

test('emptying the trash purges a task for good via sync', () => {
  const { store } = setup();
  const id = randomUUID();
  const neverSynced = randomUUID();
  const first = store.tasks.sync({ changes: [task(id, { title: 'Weg damit', note: 'Geheim', deleted_at: at })] });
  const r = store.tasks.sync({
    since: first.seq,
    changes: [
      { kind: 'task', id, patch: { purge: true } },
      { kind: 'task', id: neverSynced, patch: { purge: true } },
    ],
  });
  assert.deepEqual(r.rejected, []);
  const purged = r.items.task.find((t) => t.id === id);
  assert.equal(purged.purged, true);
  assert.equal(purged.title, undefined);
});

test('patches: repeats, subtasks, times checked', () => {
  assert.deepEqual(cleanRepeat({ unit: 'week', every: 1, weekdays: [5, 1, 1] }), { unit: 'week', every: 1, from: 'due', weekdays: [1, 5] });
  assert.deepEqual(cleanRepeat({ unit: 'month', day: 31, from: 'done' }), { unit: 'month', every: 1, from: 'done', day: 31 });
  assert.throws(() => cleanRepeat({ unit: 'hour' }), { code: 'bad_repeat' });
  assert.throws(() => cleanTaskPatch({ due_time: '25:00' }), { code: 'bad_due_time' });
  assert.throws(() => cleanTaskPatch({ priority: 4 }), { code: 'bad_priority' });
  assert.throws(() => cleanTaskPatch({ subtasks: [{ title: 'no id' }] }), { code: 'bad_subtasks' });
  assert.ok(Date.parse(cleanTaskPatch({ updated_at: '2999-01-01T00:00:00Z' }).updated_at) <= Date.now());
});

test('reminders: due tasks when a device is signed up, once a day the summary', () => {
  const { store } = setup();
  const reminders = createReminders(store);
  const now = new Date(2026, 10, 21, 9, 0);
  const today = localDate(now);
  const due = randomUUID();
  const later = randomUUID();
  const noRemind = randomUUID();
  store.tasks.sync({
    changes: [
      task(due, { title: 'Zahnarzt', due_date: today, due_time: '08:45' }),
      task(later, { title: 'Später', due_date: today, due_time: '17:00' }),
      task(noRemind, { title: 'Still', due_date: today, due_time: '08:30', remind: false }),
    ],
  });
  assert.deepEqual(reminders.due(now), [], 'nothing without a device');
  store.push.save({ endpoint: 'https://fcm.googleapis.com/x', p256dh: 'k', auth: 'a' });

  const out = reminders.due(now);
  assert.deepEqual(out.map((r) => r.key).sort(), [`digest:${today}`, `task:${due}:${today}T08:45`]);
  const digest = out.find((r) => r.key.startsWith('digest'));
  assert.equal(digest.message.title, 'Heute: 3 Aufgaben');
  for (const r of out) store.push.markSent(r.key);
  assert.deepEqual(reminders.due(now), []);

  store.users.setSetting('digest', 'off');
  assert.equal(reminders.digestHour(), null);
});

test('push endpoints: only the browsers’ push services', () => {
  assert.ok(isValidPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(isValidPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x'));
  assert.ok(!isValidPushEndpoint('https://evil.example/fcm.googleapis.com'));
  assert.ok(!isValidPushEndpoint('http://fcm.googleapis.com/x'));
});

test('calendar feed: whole days, timed tasks, folded lines', () => {
  const ics = buildCalendar({
    tasks: [
      { id: 'a', title: 'Müll', due_date: '2026-11-23', due_time: null, priority: 0, subtasks: [], note: '', list_id: 'l' },
      { id: 'b', title: 'Zahnarzt, Kontrolle', due_date: '2026-11-27', due_time: '14:30', priority: 3, subtasks: [{ title: 'Karte', done: false }], note: '', list_id: null },
    ],
    lists: new Map([['l', 'Haushalt']]),
    origin: 'https://tasks.example',
  });
  assert.match(ics, /DTSTART;VALUE=DATE:20261123\r\nDTEND;VALUE=DATE:20261124/);
  assert.match(ics, /DTSTART:20261127T143000\r\nDTEND:20261127T150000/);
  assert.match(ics, /SUMMARY:Zahnarzt\\, Kontrolle/);
  assert.match(ics, /PRIORITY:1/);
  assert.match(ics, /DESCRIPTION:Haushalt/);
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
});

test('calendar feed: secret address can be rotated', () => {
  const { store } = setup();
  const mine = store.icsToken();
  assert.equal(store.icsToken(), mine);
  assert.equal(store.isIcsToken(mine), true);
  assert.equal(store.isIcsToken('wrong'), false);
  store.resetIcsToken();
  assert.equal(store.isIcsToken(mine), false);
  assert.equal(store.isIcsToken(store.icsToken()), true);
});

test('calendar feed: switched off no address works, a new one switches it on; an area of its own', () => {
  const { store } = setup();
  const mine = store.icsToken();
  store.icsOff();
  assert.equal(store.icsToken(), null);
  assert.equal(store.isIcsToken(mine), false);
  assert.equal(store.isIcsToken('off'), false);
  store.resetIcsToken();
  assert.equal(store.isIcsToken(store.icsToken()), true);
  assert.equal(store.icsArea(), null);
  store.setIcsArea('a1');
  assert.equal(store.icsArea(), 'a1');
  store.setIcsArea(null);
  assert.equal(store.icsArea(), null);
  assert.match(buildCalendar({ tasks: [], name: 'To-do · Arbeit' }), /X-WR-CALNAME:To-do · Arbeit/);
});

test('a task can name a list not synced yet (made offline)', () => {
  const { store } = setup();
  const later = randomUUID();
  const r = store.tasks.sync({ changes: [task(randomUUID(), { list_id: later })] });
  assert.deepEqual(r.rejected, []);
  assert.equal(r.items.task[0].list_id, later);
  const after = store.tasks.sync({ changes: [{ kind: 'list', id: later, patch: { name: 'Neu' } }] });
  assert.deepEqual(after.rejected, []);
});

test('push: keeps the latest devices only', () => {
  const { store } = setup();
  for (let i = 0; i < MAX_DEVICES + 5; i++) store.push.save({ endpoint: `https://fcm.googleapis.com/fcm/send/${i}`, p256dh: 'k', auth: 'a' });
  const endpoints = store.push.list().map((s) => s.endpoint);
  assert.equal(endpoints.length, MAX_DEVICES);
  assert.ok(!endpoints.includes('https://fcm.googleapis.com/fcm/send/0'));
  assert.ok(endpoints.includes(`https://fcm.googleapis.com/fcm/send/${MAX_DEVICES + 4}`));
});

test('push: sent to all devices at once; a slow or broken one leaves the others, expired ones go', { timeout: 5000 }, async () => {
  const { store } = setup();
  for (const name of ['slow', 'gone', 'ok']) store.push.save({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, p256dh: 'k', auth: 'a' });
  const started = [];
  const options = [];
  let startedAll;
  const allStarted = new Promise((resolve) => (startedAll = resolve));
  const reminders = createReminders(store, {
    sendPush: async ({ endpoint }, payload, opts) => {
      started.push(endpoint.split('/').at(-1));
      options.push(opts);
      if (started.length === 3) startedAll();
      if (endpoint.endsWith('gone')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
      // Only gives up once the others have started: one after another, this would never end
      if (endpoint.endsWith('slow')) {
        await allStarted;
        throw new Error('Socket timeout');
      }
    },
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await reminders.send({ title: 'x' }), true);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(started.sort(), ['gone', 'ok', 'slow']);
  assert.ok(options.every((o) => o.timeout > 0), 'each request has a timeout');
  assert.deepEqual(store.push.list().map((s) => s.endpoint.split('/').at(-1)).sort(), ['ok', 'slow']);
});

test('calendar feed: no bare line breaks or control characters', () => {
  const ics = buildCalendar({ tasks: [{ id: 'a', title: 'eins\rzwei\u0007drei', due_date: '2026-11-23', due_time: null, priority: 0, subtasks: [], note: 'a\r\nb\nc', list_id: null }] });
  assert.match(ics, /SUMMARY:eins\\nzweidrei\r\n/);
  assert.match(ics, /DESCRIPTION:a\\nb\\nc\r\n/);
  assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(ics));
  assert.ok(ics.split('\r\n').every((l) => !l.includes('\r') && !l.includes('\n')));
});

test('friends from Contacts on a task, and the tasks about one friend', () => {
  const { store } = setup();
  const [a, b, c, d] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const anna = [{ id: 7, name: 'Anna' }];
  const r = store.tasks.sync({ changes: [
    task(a, { title: 'Geschenk', people: [...anna, { id: 9, name: 'Ben' }, { id: 7, name: 'Anna again' }], due_date: '2026-12-01' }),
    task(b, { title: 'Anrufen', people: anna, done_at: at }),
    task(c, { title: 'Ohne' }),
    task(d, { title: 'Gelöscht', people: anna, deleted_at: at }),
  ] });
  assert.deepEqual(r.rejected, []);
  assert.deepEqual(r.items.task.find((x) => x.id === a).people, [{ id: 7, name: 'Anna' }, { id: 9, name: 'Ben' }]);
  assert.deepEqual(r.items.task.find((x) => x.id === c).people, []);
  assert.deepEqual(store.tasks.tasksAbout(7).map((x) => x.title), ['Geschenk', 'Anrufen']);
  assert.deepEqual(store.tasks.tasksAbout(9).map((x) => x.title), ['Geschenk']);
  assert.throws(() => cleanTaskPatch({ people: [{ id: 'x', name: 'Anna' }] }), /bad_people/);
  assert.throws(() => cleanTaskPatch({ people: 'Anna' }), /bad_people/);
});

test("Start's overview: Today's tasks, past their deadline first, then most important first; 8 listed, all counted", () => {
  const { store } = setup();
  const list = randomUUID();
  const ids = {};
  const add = (name, fields) => {
    ids[name] = randomUUID();
    store.tasks.sync({ changes: [task(ids[name], { title: name, ...fields })] });
  };
  store.tasks.sync({ changes: [{ kind: 'list', id: list, patch: { name: 'Haushalt', position: 1 } }] });
  add('old', { due_date: '2026-11-01' });
  add('yesterday-high', { due_date: '2026-11-29', priority: 3 });
  add('yesterday', { due_date: '2026-11-29' });
  add('today-9', { due_date: '2026-11-30', due_time: '09:00', list_id: list });
  add('today-no-time', { due_date: '2026-11-30' });
  add('today-high-18', { due_date: '2026-11-30', due_time: '18:00', priority: 3, subtasks: [{ id: 'a', title: 'Sub', done: false }] });
  add('late-high', { deadline: '2026-11-28', priority: 3 });
  add('late', { due_date: '2026-12-05', deadline: '2026-11-29' }); // reminder ahead, deadline gone
  add('deadline-today', { deadline: '2026-11-30' });
  add('back', { wait_until: '2026-11-30' });
  add('waiting', { due_date: '2026-11-29', wait_until: '2026-12-02' });
  add('deadline-ahead', { deadline: '2026-12-10' });
  add('tomorrow', { due_date: '2026-12-01' });
  add('no-date', {});
  add('done', { due_date: '2026-11-30', done_at: at });
  add('deleted', { due_date: '2026-11-30', deleted_at: at });

  const r = store.tasks.dueBy('2026-11-30', 20);
  assert.equal(r.overdue, 2);
  assert.equal(r.today, 8);
  assert.deepEqual(r.tasks.map((x) => x.title), [
    'late-high', 'late', // past their deadline
    'yesterday-high', 'today-high-18', // then by priority, date and time
    'old', 'yesterday', 'today-9', 'today-no-time', 'deadline-today', 'back',
  ]);
  assert.deepEqual(r.tasks.map((x) => x.overdue), [true, true, false, false, false, false, false, false, false, false]);
  assert.deepEqual(r.tasks[6], { id: ids['today-9'], title: 'today-9', due_date: '2026-11-30', due_time: '09:00', deadline: null, overdue: false, priority: 0, list: 'Haushalt' });
  assert.equal(r.tasks[0].list, null);

  for (let i = 0; i < 10; i++) add(`more-${i}`, { due_date: '2026-11-30' });
  const many = store.tasks.dueBy('2026-11-30');
  assert.equal(many.tasks.length, 8);
  assert.equal(many.overdue, 2);
  assert.equal(many.today, 18);
});

test('deadline and waiting: days in the calendar; the morning overview has what Today has', () => {
  assert.equal(cleanTaskPatch({ deadline: '2026-12-24', wait_until: null }).deadline, '2026-12-24');
  assert.throws(() => cleanTaskPatch({ deadline: '2026-02-30' }), { code: 'bad_deadline' });
  assert.throws(() => cleanTaskPatch({ wait_until: 'soon' }), { code: 'bad_wait_until' });

  const { store } = setup();
  const reminders = createReminders(store);
  const now = new Date(2026, 10, 30, 9, 0);
  const waiting = randomUUID();
  store.tasks.sync({
    changes: [
      task(randomUUID(), { title: 'Steuer', deadline: '2026-11-20' }),
      task(randomUUID(), { title: 'Anrufen', due_date: '2026-11-30' }),
      task(randomUUID(), { title: 'Angebot', wait_until: '2026-11-30' }),
      task(waiting, { title: 'Feedback', due_date: '2026-11-30', due_time: '08:30', wait_until: '2026-12-03' }),
      task(randomUUID(), { title: 'Irgendwann' }),
    ],
  });
  store.push.save({ endpoint: 'https://fcm.googleapis.com/x', p256dh: 'k', auth: 'a' });
  const out = reminders.due(now);
  // The waiting one stays quiet, its 8:30 too
  assert.deepEqual(out.map((r) => r.key), ['digest:2026-11-30']);
  assert.equal(out[0].message.title, 'Heute: 3 Aufgaben · 1 überfällig');
  assert.equal(out[0].message.body, 'Steuer, Anrufen, Angebot');

  // Synced like any other field
  const r = store.tasks.sync({ since: 0, changes: [] });
  assert.equal(r.items.task.find((x) => x.id === waiting).wait_until, '2026-12-03');
});

test('calendar feed: a task without a reminder is on its deadline', () => {
  const ics = buildCalendar({ tasks: [{ id: 'a', title: 'Steuer', due_date: null, due_time: null, deadline: '2026-07-31', subtasks: [], priority: 0, note: '' }] });
  assert.match(ics, /DTSTART;VALUE=DATE:20260731/);
});

test('due dates must be days in the calendar', () => {
  assert.throws(() => cleanTaskPatch({ due_date: '2026-02-31' }), { code: 'bad_due_date' });
  assert.throws(() => cleanTaskPatch({ due_date: '2026-04-31' }), { code: 'bad_due_date' });
  assert.throws(() => cleanTaskPatch({ due_date: '2027-02-29' }), { code: 'bad_due_date' });
  assert.equal(cleanTaskPatch({ due_date: '2028-02-29' }).due_date, '2028-02-29');
  assert.equal(cleanTaskPatch({ due_date: null }).due_date, null);
});

test('the trash empties deleted areas too', () => {
  const { store } = setup();
  const old = randomUUID();
  const kept = randomUUID();
  store.tasks.sync({
    changes: [
      { kind: 'area', id: old, patch: { name: 'Alt', members: [], deleted_at: '2026-01-01T00:00:00Z', created_at: at, updated_at: at } },
      { kind: 'area', id: kept, patch: { name: 'Neu', members: [], created_at: at, updated_at: at } },
    ],
  });
  store.tasks.emptyOldTrash(7);
  const areas = store.tasks.sync({ since: 0 }).items.area;
  assert.equal(areas.find((a) => a.id === old).purged, true);
  assert.equal(areas.find((a) => a.id === kept).name, 'Neu');
});

test("push: the services' contact is VAPID_SUBJECT, else To-do's own https address", () => {
  const { store } = setup();
  const reminders = createReminders(store);
  const before = process.env.VAPID_SUBJECT;
  delete process.env.VAPID_SUBJECT;
  try {
    reminders.setup();
    assert.equal(reminders.subject(), 'mailto:todo@localhost');
    reminders.setOrigin('http://localhost:3073');
    reminders.setOrigin('https://localhost');
    assert.equal(reminders.subject(), 'mailto:todo@localhost');
    reminders.setOrigin('https://tasks.example.org');
    assert.equal(reminders.subject(), 'https://tasks.example.org');
    process.env.VAPID_SUBJECT = 'mailto:me@example.org';
    assert.equal(reminders.subject(), 'mailto:me@example.org');
  } finally {
    if (before === undefined) delete process.env.VAPID_SUBJECT;
    else process.env.VAPID_SUBJECT = before;
  }
});

test('legacy multi-user database migrates tasks, lists, areas, push and ics/digest settings cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'todo-mig-'));
  const file = join(dir, 'todo.db');
  try {
    const raw = new DatabaseSync(file);
    raw.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'de', session_version INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE lists (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '', color TEXT, position REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, purged INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL);
      CREATE TABLE tasks (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, list_id TEXT, title TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', due_date TEXT, due_time TEXT, repeat TEXT, priority INTEGER NOT NULL DEFAULT 0, subtasks TEXT NOT NULL DEFAULT '[]', people TEXT NOT NULL DEFAULT '[]', remind INTEGER NOT NULL DEFAULT 1, done_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, purged INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL);
      CREATE TABLE areas (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '', position REAL NOT NULL DEFAULT 0, members TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, purged INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL);
      CREATE TABLE push_subscriptions (endpoint TEXT PRIMARY KEY, user_id INTEGER NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL);
      INSERT INTO users VALUES (1, 'felix', 'Felix', 'x', 'de', 0, '${at}');
      INSERT INTO settings VALUES ('ics:1', 'secret-ics-token'), ('digest:1', '9');
    `);
    const listId = randomUUID();
    const taskId = randomUUID();
    const areaId = randomUUID();
    raw.prepare(`INSERT INTO lists VALUES (?, 1, 'Arbeit', 'blue', 1, '${at}', '${at}', NULL, 0, 1)`).run(listId);
    raw.prepare(`INSERT INTO tasks (id, user_id, list_id, title, created_at, updated_at, seq) VALUES (?, 1, ?, 'Alt', '${at}', '${at}', 2)`).run(taskId, listId);
    raw.prepare(`INSERT INTO areas VALUES (?, 1, 'Job', 1, '[]', '${at}', '${at}', NULL, 0, 3)`).run(areaId);
    raw.prepare(`INSERT INTO push_subscriptions VALUES ('https://fcm.googleapis.com/old', 1, 'k', 'a', '${at}')`).run();
    raw.close();

    const store = openDatabase(file);
    try {
      assert.equal(store.isIcsToken('secret-ics-token'), true);
      assert.equal(createReminders(store).digestHour(), 9);
      assert.equal(store.push.count(), 1);
      const all = store.tasks.sync({ since: 0 });
      assert.equal(all.items.list[0].id, listId);
      assert.equal(all.items.task[0].id, taskId);
      assert.equal(all.items.area[0].id, areaId);
    } finally {
      store.db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
