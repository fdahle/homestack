// Copied from kit/server/links.test.js by kit/sync.mjs. Change it there, not here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askLink, linkTarget, linkToken, linkTokens, mountLink, mountLinkAction, parseApps } from './links.js';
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

// --- one secret for all links ---

const SECRET = 'test-secret-not-a-real-one';
const APPS = 'puls=https://fitness.example.org todo=https://tasks.example.org';

test('the shared secret gives each app a token of its own, the same on both sides', () => {
  const env = { HOMESTACK_LINK_SECRET: SECRET, HOMESTACK_APPS: APPS };
  const asked = linkTokens('', { id: 'puls', env });
  const asking = linkTarget('PULS', 'Puls', env);
  assert.deepEqual(asked, [asking.token]);
  assert.equal(asking.url, 'http://puls:3000');
  assert.equal(asking.enabled, true);
  assert.equal(asking.token, linkToken(SECRET, 'puls'));
  assert.notEqual(linkToken(SECRET, 'puls'), linkToken(SECRET, 'todo'));
  assert.notEqual(linkToken(SECRET, 'puls'), linkToken('another-secret', 'puls'));
  assert.match(asking.token, /^[0-9a-f]{64}$/);
});

test("the app's own tokens and address win over the shared secret", () => {
  const env = { HOMESTACK_LINK_SECRET: SECRET, HOMESTACK_APPS: APPS, PULS_URL: 'http://elsewhere:4000/', PULS_LINK_TOKEN: 'own' };
  assert.deepEqual(linkTarget('PULS', 'Puls', env), { enabled: true, name: 'Puls', url: 'http://elsewhere:4000', token: 'own' });
  assert.deepEqual(linkTokens('own other', { id: 'puls', env }), ['own', 'other']);
});

test('the shared secret asks only apps listed in HOMESTACK_APPS, and needs to know who is asked', () => {
  const env = { HOMESTACK_LINK_SECRET: SECRET, HOMESTACK_APPS: APPS };
  assert.equal(linkTarget('STAMMTISCH', 'Stammtisch', env).enabled, false);
  assert.equal(linkTarget('PULS', 'Puls', { HOMESTACK_APPS: APPS }).enabled, false);
  assert.deepEqual(linkTokens('', { env }), []);
  assert.deepEqual(linkTokens('', { id: 'puls', env: { HOMESTACK_APPS: APPS } }), []);
});

test('a link mounted with its id answers the token from the shared secret', async () => {
  const before = process.env.HOMESTACK_LINK_SECRET;
  process.env.HOMESTACK_LINK_SECRET = SECRET;
  const app = createApp();
  mountLink(app, '/api/link/hello', () => ({ hello: 'you' }), { id: 'puls' });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    const target = linkTarget('PULS', 'Puls', { HOMESTACK_LINK_SECRET: SECRET, HOMESTACK_APPS: APPS, PULS_URL: url });
    assert.deepEqual(await askLink(target, '/api/link/hello'), { hello: 'you' });
    await assert.rejects(askLink({ ...target, token: linkToken(SECRET, 'todo') }, '/api/link/hello'), /rejected the link token/);
  } finally {
    server.close();
    if (before === undefined) delete process.env.HOMESTACK_LINK_SECRET;
    else process.env.HOMESTACK_LINK_SECRET = before;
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
