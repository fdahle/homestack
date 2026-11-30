import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askToday, todayTargets } from './today.js';

test('only apps with a token are asked, at their container by default', () => {
  const targets = todayTargets({ TODO_LINK_TOKEN: 'a', REGAL_LINK_TOKEN: 'b', REGAL_URL: 'http://books:3000/', WATCHLIST_URL: 'http://watchlist:3000' });
  assert.deepEqual(targets.map((t) => [t.id, t.target.url, t.target.token]), [
    ['todo', 'http://todo:3000', 'a'],
    ['regal', 'http://books:3000', 'b'],
  ]);
});

test('every app is asked with the name; a broken one shows as an error, the rest still come', async () => {
  const targets = todayTargets({ TODO_LINK_TOKEN: 'a', STAMMTISCH_LINK_TOKEN: 'b', CHECKPOINT_LINK_TOKEN: 'c' });
  const asked = [];
  const fetch = async (url, init) => {
    asked.push([url, init.headers.Authorization]);
    if (url.startsWith('http://stammtisch')) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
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
      ['http://stammtisch:3000/api/link/today?user=felix%20%C3%A4', 'Bearer b'],
      ['http://checkpoint:3000/api/link/today?user=felix%20%C3%A4', 'Bearer c'],
    ]);
    assert.deepEqual(sections[0], { app: 'todo', data: { tasks: [{ id: 1 }] } });
    // The page gets a plain code; the details (internal addresses) stay in the log
    assert.deepEqual(sections[1], { app: 'stammtisch', error: 'unreachable' });
    assert.deepEqual(sections[2], { app: 'checkpoint', error: 'unreachable' });
    assert.match(logged.join('\n'), /can't be reached at http:\/\/stammtisch:3000/);
    assert.match(logged.join('\n'), /rejected the link token/);
  } finally {
    console.warn = warn;
  }
});
