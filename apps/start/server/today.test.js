import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actToday, askToday, todayTargets } from './today.js';

test('only apps with a token are asked, at their container by default', () => {
  const targets = todayTargets({ TODO_LINK_TOKEN: 'a', REGAL_LINK_TOKEN: 'b', REGAL_URL: 'http://books:3000/', WATCHLIST_URL: 'http://watchlist:3000' });
  assert.deepEqual(targets.map((t) => [t.id, t.target.url, t.target.token]), [
    ['todo', 'http://todo:3000', 'a'],
    ['regal', 'http://books:3000', 'b'],
  ]);
});

test('every app is asked with the name; a broken one shows as an error, the rest still come', async () => {
  const targets = todayTargets({ TODO_LINK_TOKEN: 'a', CONTACTS_LINK_TOKEN: 'b', CHECKPOINT_LINK_TOKEN: 'c' });
  const asked = [];
  const fetch = async (url, init) => {
    asked.push([url, init.headers.Authorization]);
    if (url.startsWith('http://contacts')) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    if (url.startsWith('http://checkpoint')) return new Response(JSON.stringify({ error: 'wrong_token' }), { status: 401, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ tasks: [{ id: 1 }] }), { headers: { 'content-type': 'application/json' } });
  };
  const warn = console.warn;
  const logged = [];
  console.warn = (m) => logged.push(m);
  try {
    const sections = await askToday(targets, 'felix ä', { fetch });
    assert.deepEqual(asked, [
      ['http://todo:3000/api/link/today?user=felix%20%C3%A4', 'Bearer a'],
      ['http://contacts:3000/api/link/today?user=felix%20%C3%A4', 'Bearer b'],
      ['http://checkpoint:3000/api/link/today?user=felix%20%C3%A4', 'Bearer c'],
    ]);
    assert.deepEqual(sections[0], { app: 'todo', data: { tasks: [{ id: 1 }] } });
    // The page gets a plain code; the details (internal addresses) stay in the log
    assert.deepEqual(sections[1], { app: 'contacts', error: 'unreachable' });
    assert.deepEqual(sections[2], { app: 'checkpoint', error: 'unreachable' });
    assert.match(logged.join('\n'), /can't be reached at http:\/\/contacts:3000/);
    assert.match(logged.join('\n'), /rejected the link token/);
  } finally {
    console.warn = warn;
  }
});

test("a card writes only through the actions listed; the app's no comes back as its code", async () => {
  const targets = todayTargets({ PULS_LINK_TOKEN: 'p', TODO_LINK_TOKEN: 't' });
  const asked = [];
  const fetch = async (url, init) => {
    asked.push([url, init.method, init.body]);
    const body = JSON.parse(init.body);
    if (!body.text) return new Response(JSON.stringify({ error: 'bad_text' }), { status: 400, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ food: { kcal: 420 } }), { headers: { 'content-type': 'application/json' } });
  };
  assert.deepEqual(await actToday(targets, 'puls', 'meal', { text: 'Müsli' }, 'felix', { fetch }), { app: 'puls', data: { food: { kcal: 420 } } });
  assert.deepEqual(asked[0], ['http://puls:3000/api/link/meal?user=felix', 'POST', '{"text":"Müsli"}']);
  await assert.rejects(actToday(targets, 'puls', 'meal', {}, 'felix', { fetch }), (e) => e.status === 400 && e.code === 'bad_text');
  await assert.rejects(actToday(targets, 'todo', 'meal', {}, 'felix', { fetch }), (e) => e.status === 404);
  await assert.rejects(actToday(targets, 'puls', 'delete', {}, 'felix', { fetch }), (e) => e.status === 404);
  await assert.rejects(actToday(todayTargets({}), 'puls', 'meal', { text: 'x' }, 'felix', { fetch }), (e) => e.status === 404);
  assert.equal(asked.length, 2);
});

test('with an area, only To-do and Notizbuch are asked for it', async () => {
  const targets = todayTargets({ TODO_LINK_TOKEN: 'a', NOTIZBUCH_LINK_TOKEN: 'n', WATCHLIST_LINK_TOKEN: 'w' });
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  };
  await askToday(targets, 'felix', { fetch, area: 'Büro & Co' });
  assert.deepEqual(asked, [
    'http://todo:3000/api/link/today?user=felix&area=B%C3%BCro%20%26%20Co',
    'http://notizbuch:3000/api/link/today?user=felix&area=B%C3%BCro%20%26%20Co',
    'http://watchlist:3000/api/link/today?user=felix',
  ]);
});

test('Calendar and Contacts are asked for the mode, not the area', async () => {
  const targets = todayTargets({ CALENDAR_LINK_TOKEN: 't', TODO_LINK_TOKEN: 'a', CONTACTS_LINK_TOKEN: 'p' });
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  };
  await askToday(targets, 'felix', { fetch, area: 'Arbeit', mode: 'work' });
  assert.deepEqual(asked, ['http://calendar:3000/api/link/today?user=felix&mode=work', 'http://todo:3000/api/link/today?user=felix&area=Arbeit', 'http://contacts:3000/api/link/today?user=felix&mode=work']);
});

test('Contacts falls back to the old STAMMTISCH_ variables; Calendar takes a quick appointment', async () => {
  const [contacts] = todayTargets({ STAMMTISCH_LINK_TOKEN: 's' });
  assert.deepEqual([contacts.id, contacts.target.url, contacts.target.token], ['contacts', 'http://contacts:3000', 's']);
  const targets = todayTargets({ CALENDAR_LINK_TOKEN: 't' });
  const asked = [];
  const fetch = async (url, init) => {
    asked.push([url, init.body]);
    return new Response('{"events":[]}', { headers: { 'content-type': 'application/json' } });
  };
  await actToday(targets, 'calendar', 'event', { text: 'Zahnarzt Fr 14:30', mode: 'work' }, 'felix', { fetch });
  assert.deepEqual(asked, [['http://calendar:3000/api/link/event?user=felix', '{"text":"Zahnarzt Fr 14:30","mode":"work"}']]);
});

test("Regal's card can set the page of a book; it answers with its card", async () => {
  const targets = todayTargets({ REGAL_LINK_TOKEN: 'r' });
  const asked = [];
  const fetch = async (url, init) => {
    asked.push([url, init.body]);
    return new Response(JSON.stringify({ books: [{ id: 4, page: 120 }], book: { id: 4, page: 120 } }), { headers: { 'content-type': 'application/json' } });
  };
  const { data } = await actToday(targets, 'regal', 'page', { id: 4, page: 120 }, 'felix', { fetch });
  assert.deepEqual(data.books, [{ id: 4, page: 120 }]);
  assert.deepEqual(asked, [['http://regal:3000/api/link/page?user=felix', '{"id":4,"page":120}']]);
  await assert.rejects(actToday(targets, 'regal', 'done', {}, 'felix', { fetch }), (e) => e.status === 404);
});

test("Contacts' card can settle a plan whose day has passed", async () => {
  const targets = todayTargets({ CONTACTS_LINK_TOKEN: 'p' });
  const asked = [];
  const fetch = async (url, init) => {
    asked.push([url, init.body]);
    return new Response(JSON.stringify({ id: 7, title: 'Grillen', status: 'done' }), { headers: { 'content-type': 'application/json' } });
  };
  const { data } = await actToday(targets, 'contacts', 'settle', { id: 7, status: 'done' }, 'felix', { fetch });
  assert.equal(data.status, 'done');
  assert.deepEqual(asked, [['http://contacts:3000/api/link/settle?user=felix', '{"id":7,"status":"done"}']]);
});
