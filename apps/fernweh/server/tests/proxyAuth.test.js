// Signing in, with Fernweh's own accounts and through the homestack login (Authelia in front,
// AUTH_PROXY_SECRET set), against the real app (server/server.js). Both are the design kit's
// (server/accounts.js); the secret is read on every request, so the tests switch it.
import test, { before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'

process.env.MAPPER_DB_PATH = ':memory:'
process.env.PORT = '0'
delete process.env.AUTH_PROXY_SECRET
// Everyone Authelia lets through, unless a test says otherwise (empty would let nobody in)
process.env.AUTH_PROXY_USERS = '*'
delete process.env.ADMIN_PASSWORD
delete process.env.STAMMTISCH_URL
const { server } = await import('../server.js')
const { users } = await import('../accounts.js')
const { hashPassword } = await import('../kit/auth.js')

const SECRET = 'the-shared-secret-from-nginx'
const PASSWORD = 'a long enough password'
let base
before(async () => {
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${server.address().port}`
  users.createUser({ username: 'owner', displayName: 'Owner', passwordHash: await hashPassword(PASSWORD) })
})
after(async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)) })
afterEach(() => { delete process.env.AUTH_PROXY_SECRET; process.env.AUTH_PROXY_USERS = '*' })

async function call(path, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  let data = null
  try { data = await res.json() } catch { /* not JSON */ }
  return { status: res.status, data, cookie: res.headers.get('set-cookie') }
}
const viaProxy = (secret = SECRET, user = 'felix') => ({ 'X-Auth-Proxy-Secret': secret, ...(user ? { 'Remote-User': user } : {}) })
const signIn = async () => (await call('/api/login', { method: 'POST', body: { username: 'owner', password: PASSWORD } })).cookie.split(';')[0]

test('without AUTH_PROXY_SECRET the own login works and proxy headers mean nothing', async () => {
  assert.equal((await call('/api/me')).status, 401)
  assert.equal((await call('/api/markers', { headers: viaProxy() })).status, 401)
  assert.equal((await call('/api/login', { method: 'POST', body: { username: 'owner', password: 'wrong' } })).status, 401)
  const cookie = await signIn()
  assert.equal((await call('/api/markers', { headers: { Cookie: cookie } })).status, 200)
  const me = (await call('/api/me', { headers: { Cookie: cookie } })).data
  assert.equal(me.username, 'owner')
  assert.equal(me.via_proxy, undefined)
  assert.ok(Array.isArray(me.apps), 'the other homestack apps, for the app switcher')
  assert.equal(me.password_hash, undefined)
})

test('with AUTH_PROXY_SECRET only the right secret together with Remote-User gets in', async () => {
  process.env.AUTH_PROXY_SECRET = SECRET
  assert.equal((await call('/api/markers')).status, 403)
  assert.equal((await call('/api/markers', { headers: viaProxy('wrong') })).status, 403)
  assert.equal((await call('/api/markers', { headers: viaProxy(SECRET + 'x') })).status, 403)
  assert.equal((await call('/api/markers', { headers: { 'Remote-User': 'felix' } })).status, 403)
  assert.equal((await call('/api/markers', { headers: viaProxy(SECRET, null) })).status, 403)
  const ok = await call('/api/markers', { headers: viaProxy() })
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.data, [])
  const me = (await call('/api/me', { headers: viaProxy() })).data
  assert.equal(me.via_proxy, true)
  assert.equal(me.username, 'felix', 'an account of their own, made on the first visit')
  // Everyone shares the one map
  const created = await call('/api/markers', { method: 'POST', headers: viaProxy(), body: { lat: 52, lng: 13, label: 'Via proxy' } })
  assert.equal(created.status, 201)
  assert.equal((await call('/api/markers', { headers: viaProxy(SECRET, 'anna') })).data.length, 1)
})

test('AUTH_PROXY_USERS lets only the listed names in, in any case', async () => {
  process.env.AUTH_PROXY_SECRET = SECRET
  process.env.AUTH_PROXY_USERS = ' Felix , anna'
  assert.equal((await call('/api/markers', { headers: viaProxy(SECRET, 'felix') })).status, 200)
  assert.equal((await call('/api/markers', { headers: viaProxy(SECRET, 'ANNA') })).status, 200)
  const other = await call('/api/markers', { headers: viaProxy(SECRET, 'mallory') })
  assert.equal(other.status, 403)
  assert.equal(other.data.error, 'not_logged_in')
  assert.equal(users.getUserByName('mallory'), undefined)
  assert.equal((await call('/api/markers', { method: 'POST', headers: viaProxy(SECRET, 'mallory'), body: { lat: 1, lng: 1 } })).status, 403)
  // Empty lets nobody in, so a missing setting can't open the map to everyone; * opens it
  const error = console.error
  console.error = () => {}
  process.env.AUTH_PROXY_USERS = ''
  assert.equal((await call('/api/markers', { headers: viaProxy(SECRET, 'felix') })).status, 403)
  console.error = error
  process.env.AUTH_PROXY_USERS = '*'
  assert.equal((await call('/api/markers', { headers: viaProxy(SECRET, 'mallory') })).status, 200)
})

test('behind the proxy a session cookie alone is not enough, and the password sign-in is closed', async () => {
  const cookie = await signIn()
  assert.equal((await call('/api/markers', { headers: { Cookie: cookie } })).status, 200)
  process.env.AUTH_PROXY_SECRET = SECRET
  assert.equal((await call('/api/markers', { headers: { Cookie: cookie } })).status, 403)
  const login = await call('/api/login', { method: 'POST', body: { username: 'owner', password: PASSWORD } })
  assert.equal(login.status, 400)
  assert.equal(login.data.error, 'login_via_proxy')
  assert.equal((await call('/api/me', { method: 'PATCH', headers: viaProxy(), body: { currentPassword: 'x', newPassword: 'another password' } })).status, 400)
})

test('share links and the health check stay public behind the proxy', async () => {
  process.env.AUTH_PROXY_SECRET = SECRET
  const marker = (await call('/api/markers', { method: 'POST', headers: viaProxy(), body: { lat: 48, lng: 11, label: 'Shared' } })).data
  const share = await call('/api/share-links', { method: 'POST', headers: viaProxy(), body: { filter: { markers: [marker.id] } } })
  assert.equal(share.status, 201)
  // No secret, no user: Authelia lets these through without a login (deploy/authelia.yml)
  const data = await call(`/api/public/share/${share.data.token}/data`)
  assert.equal(data.status, 200)
  assert.deepEqual(data.data.markers.map((m) => m.label), ['Shared'])
  assert.equal((await call('/api/health')).status, 200)
  assert.equal((await call('/healthz')).status, 200)
  assert.equal((await call('/api/stammtisch')).status, 403)
  assert.deepEqual((await call('/api/stammtisch', { headers: viaProxy() })).data, { enabled: false })
})

test('writes from other origins are refused; same-origin, headerless and share-password requests pass', async () => {
  const cookie = await signIn()
  const host = new URL(base).host
  const restore = (headers) => call('/api/markers/trash/999999/restore', { method: 'POST', headers: { Cookie: cookie, ...headers } })
  // A sibling subdomain shares the site, so the cookie goes along: refused here instead
  for (const headers of [{ 'Sec-Fetch-Site': 'same-site' }, { 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://evil.fdahle.de' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'same-site', Origin: base }]) {
    const res = await restore(headers)
    assert.equal(res.status, 403, JSON.stringify(headers))
    assert.match(res.data.error, /other sites/)
  }
  assert.equal((await call('/api/logout', { method: 'POST', headers: { Cookie: cookie, 'Sec-Fetch-Site': 'same-site' } })).status, 403)
  assert.equal((await call('/api/markers', { headers: { Cookie: cookie } })).status, 200, 'the session survived')
  // Same origin, typed into the address bar, or no browser at all: on to the route (404: no such trashed marker)
  for (const headers of [{ 'Sec-Fetch-Site': 'same-origin' }, { 'Sec-Fetch-Site': 'none' }, { Origin: `http://${host}` }, {}]) {
    assert.equal((await restore(headers)).status, 404, JSON.stringify(headers))
  }
  // Reading stays possible from anywhere the cookie goes; only writes are checked
  assert.equal((await call('/api/markers', { headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' } })).status, 200)
  // A share link's password may come from anywhere
  const marker = (await call('/api/markers', { method: 'POST', headers: { Cookie: cookie }, body: { lat: 1, lng: 2, label: 'Shared' } })).data
  const share = (await call('/api/share-links', { method: 'POST', headers: { Cookie: cookie }, body: { filter: { markers: [marker.id] }, password: 'a share password' } })).data
  assert.equal((await call(`/api/public/share/${share.token}/data`, { method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site' }, body: { password: 'a share password' } })).status, 200)
})
