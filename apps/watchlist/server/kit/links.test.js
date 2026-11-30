// Copied from kit/server/links.test.js by kit/sync.mjs. Change it there, not here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askLink, linkTarget, linkTokens, mountLink, mountLinkAction, parseApps } from './links.js';
import { createApp, errorHandler } from './http.js';
import { BadRequest } from './errors.js';

test('reads names and addresses, separated by spaces, commas or lines', () => {
  const apps = parseApps('todo=https://tasks.example.org/, Notizbuch=https://notes.example.org\nregal=http://localhost:3072', () => {});
  assert.deepEqual(apps, [
    { id: 'todo', url: 'https://tasks.example.org' },
    { id: 'notizbuch', url: 'https://notes.example.org' },
    { id: 'regal', url: 'http://localhost:3072' },
  ]);
});

test('leaves out unknown apps and addresses that are not http(s)', () => {
  const warnings = [];
  const apps = parseApps('mail=https://mail.example.org todo=javascript:alert(1) notizbuch=notes.example.org stapel=https://comics.example.org', (w) => warnings.push(w));
  assert.deepEqual(apps, [{ id: 'stapel', url: 'https://comics.example.org' }]);
  assert.equal(warnings.length, 3);
});

test('nothing set: no apps', () => {
  assert.deepEqual(parseApps(undefined), []);
  assert.deepEqual(parseApps(''), []);
});

test('the first address of an app counts', () => {
  assert.deepEqual(parseApps('todo=https://a.example.org todo=https://b.example.org'), [{ id: 'todo', url: 'https://a.example.org' }]);
});

// --- server to server ---

async function serve(tokens) {
  const app = createApp();
  mountLink(app, '/api/link/hello', (req) => ({ hello: req.query.name || 'you' }), { tokens });
  mountLinkAction(app, '/api/link/greet', (req) => {
    if (typeof req.body.name !== 'string') throw new BadRequest('bad_name');
    return { greeted: req.body.name, user: req.query.user };
  }, { tokens });
  app.use(errorHandler());
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

test('a link answers each of its tokens, and nothing else', async () => {
  const s = await serve(linkTokens('first-token, second-token'));
  try {
    const call = (auth) => fetch(`${s.url}/api/link/hello?name=Anna`, { headers: auth ? { Authorization: auth } : {} });
    assert.equal((await call()).status, 401);
    assert.equal((await call('Bearer wrong')).status, 401);
    const ok = await call('Bearer second-token');
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await ok.json(), { hello: 'Anna' });
  } finally {
    s.close();
  }
});

test('without LINK_TOKEN the link is not there', async () => {
  const s = await serve([]);
  try {
    const res = await fetch(`${s.url}/api/link/hello`, { headers: { Authorization: 'Bearer x' } });
    assert.equal(res.status, 404);
  } finally {
    s.close();
  }
});

test('askLink: the answer, or an error in plain words', async () => {
  const s = await serve(['tok']);
  try {
    const good = linkTarget('TODO', 'To-do', { TODO_URL: `${s.url}/`, TODO_LINK_TOKEN: 'tok' });
    assert.equal(good.url, s.url);
    assert.deepEqual(await askLink(good, '/api/link/hello?name=Ben'), { hello: 'Ben' });
    await assert.rejects(askLink({ ...good, token: 'nope' }, '/api/link/hello'), /rejected the link token/);
    await assert.rejects(askLink(linkTarget('TODO', 'To-do', {}), '/x'), /isn't set up/);
    await assert.rejects(askLink({ ...good, url: 'http://127.0.0.1:1' }, '/x'), /can't be reached/);
  } finally {
    s.close();
  }
});

test('a link action takes a JSON body with the same token, and says no in its own words', async () => {
  const s = await serve(['tok']);
  try {
    const target = linkTarget('PULS', 'Puls', { PULS_URL: s.url, PULS_LINK_TOKEN: 'tok' });
    assert.deepEqual(await askLink(target, '/api/link/greet?user=felix', { body: { name: 'Anna' } }), { greeted: 'Anna', user: 'felix' });
    const err = await askLink(target, '/api/link/greet', { body: { name: 3 } }).catch((e) => e);
    assert.equal(err.status, 400);
    assert.equal(err.code, 'bad_name');
    await assert.rejects(askLink({ ...target, token: 'nope' }, '/api/link/greet', { body: {} }), /rejected the link token/);
    // A GET doesn't reach an action
    assert.equal((await fetch(`${s.url}/api/link/greet`, { headers: { Authorization: 'Bearer tok' } })).status, 404);
  } finally {
    s.close();
  }
});
