import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchAll } from './search.js';
import { todayTargets } from './today.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('all apps at once; hits in their order, empty ones and old apps left out, a broken one named', async () => {
  const targets = todayTargets({ TODO_LINK_TOKEN: 'a', NOTIZBUCH_LINK_TOKEN: 'b', REGAL_LINK_TOKEN: 'c', STAPEL_LINK_TOKEN: 'd', PULS_LINK_TOKEN: 'e', CHECKPOINT_LINK_TOKEN: 'f' });
  const asked = [];
  const fetch = async (url) => {
    asked.push(new URL(url).host);
    if (url.startsWith('http://todo')) return json({ hits: [{ id: 1, title: 'Müll rausbringen', detail: '', path: '/task/1' }], more: 2 });
    if (url.startsWith('http://notizbuch')) return json({ hits: [], more: 0 });
    if (url.startsWith('http://puls')) return json({ hits: [{ id: 2, title: 'Müsli', detail: '', path: '/food/meal/2', kind: 'meal' }], more: 0 });
    if (url.startsWith('http://regal')) return json({ error: 'not_found' }, 404);
    if (url.startsWith('http://checkpoint')) return new Response('<html>', { status: 404 });
    throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { results } = await searchAll(targets, '  müll ', { fetch });
    assert.ok(asked.includes('puls:3000'));
    assert.deepEqual(results, [
      { app: 'todo', hits: [{ id: 1, title: 'Müll rausbringen', detail: '', path: '/task/1' }], more: 2 },
      { app: 'stapel', error: 'unreachable' },
      { app: 'puls', hits: [{ id: 2, title: 'Müsli', detail: '', path: '/food/meal/2', kind: 'meal' }], more: 0 },
    ]);
  } finally {
    console.warn = warn;
  }
});

test('a query too short or too long is refused', async () => {
  for (const q of ['', ' a ', 'x'.repeat(101), undefined]) await assert.rejects(searchAll([], q), /bad_query/);
});

test('in a mode: To-do and Notizbuch get its area, Calendar and Contacts the mode', async () => {
  const targets = todayTargets({ TODO_LINK_TOKEN: 'a', CONTACTS_LINK_TOKEN: 'p', CALENDAR_LINK_TOKEN: 't', WATCHLIST_LINK_TOKEN: 'w' });
  const asked = [];
  const fetch = async (url) => {
    asked.push(new URL(url).search.slice(1));
    return json({ hits: [], more: 0 });
  };
  await searchAll(targets, 'anna', { fetch, mode: 'work', area: 'Arbeit', exclude: ['watchlist'] });
  assert.deepEqual(asked.sort(), ['q=anna&area=Arbeit', 'q=anna&mode=work', 'q=anna&mode=work']);
});

test('exclude and apps options filter which apps are searched (e.g. work mode hides private apps)', async () => {
  const targets = todayTargets({ TODO_LINK_TOKEN: 'a', WATCHLIST_LINK_TOKEN: 'b', REGAL_LINK_TOKEN: 'c', NOTIZBUCH_LINK_TOKEN: 'd' });
  const asked = [];
  const fetch = async (url) => {
    asked.push(new URL(url).hostname);
    return json({ hits: [{ id: 1, title: 'Treffer', detail: '', path: '/1' }], more: 0 });
  };
  const work = await searchAll(targets, 'treffer', { fetch, exclude: ['watchlist', 'regal'] });
  assert.deepEqual(asked, ['todo', 'notizbuch']);
  assert.deepEqual(work.results.map((r) => r.app), ['todo', 'notizbuch']);

  asked.length = 0;
  const only = await searchAll(targets, 'treffer', { fetch, apps: ['todo', 'regal'], exclude: ['regal'] });
  assert.deepEqual(asked, ['todo']);
  assert.deepEqual(only.results.map((r) => r.app), ['todo']);
});
