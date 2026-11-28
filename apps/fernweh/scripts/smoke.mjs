import assert from 'node:assert/strict'
// Explicitly isolate storage and authentication before importing the application.
process.env.MAPPER_DB_PATH = ':memory:'
process.env.ADMIN_USER = 'smoke'
process.env.ADMIN_PASSWORD = 'smoke-test-password'
delete process.env.AUTH_PROXY_SECRET
// One proxy in front (nginx), as with Docker Compose: it says the request came over HTTPS
process.env.TRUST_PROXY = '1'
process.env.PORT = '0'
process.env.NODE_ENV = 'production'
const { server } = await import('../server/server.js')
if (!server.listening) await new Promise(resolve => server.once('listening', resolve))
const base = `http://localhost:${server.address().port}`
try {
  const page = await fetch(base)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-security-policy'), /font-src 'self' data:;/)
  assert.equal(page.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
  // Sibling homestack apps may show Fernweh's icon (their app switcher), other sites nothing
  assert.equal((await fetch(base + '/icon.svg')).headers.get('cross-origin-resource-policy'), 'same-site')
  assert.equal(page.headers.get('cache-control'), 'no-cache')
  const html = await page.text()
  // The build's own script (index.html also loads /theme-init.js, light or dark before the first paint)
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)[1]
  assert.equal((await fetch(base + '/theme-init.js')).status, 200)
  const asset = await fetch(base + script)
  assert.equal(asset.status, 200)
  assert.match(asset.headers.get('cache-control'), /immutable/)
  // An outdated chunk after a redeploy must fail loudly instead of returning index.html.
  assert.equal((await fetch(base + '/assets/MapView-outdated.js')).status, 404)
  assert.equal((await fetch(base + '/share/some-token')).status, 200)
  assert.match((await fetch(base + '/manifest.webmanifest')).headers.get('content-type'), /^application\/manifest\+json(;|$)/)
  assert.equal((await fetch(base + '/sw.js')).status, 200)
  const oversized = JSON.stringify({ password: 'x'.repeat(3 * 1024 * 1024) })
  assert.equal((await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: oversized })).status, 413)
  // Anonymous restore bodies are rejected before being parsed (malformed JSON would otherwise give 400).
  assert.equal((await fetch(base + '/api/backup/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' + 'x'.repeat(3 * 1024 * 1024) })).status, 401)
  assert.equal((await fetch(base + '/api/health')).status, 200)
  assert.equal((await fetch(base + '/api/unknown')).status, 404)
  assert.equal((await fetch(base + '/api/markers')).status, 401)
  assert.equal((await fetch(base + '/api/stammtisch')).status, 401)
  // The account from ADMIN_USER / ADMIN_PASSWORD, made on start; over HTTPS the cookie is Secure
  const login = (password) => fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' }, body: JSON.stringify({ username: 'smoke', password }) })
  assert.equal((await login('wrong password')).status, 401)
  const signedIn = await login('smoke-test-password')
  assert.equal(signedIn.status, 200)
  assert.match(signedIn.headers.get('set-cookie'), /; Secure/)
  assert.match(signedIn.headers.get('set-cookie'), /; HttpOnly/)
  const cookie = signedIn.headers.get('set-cookie').split(';')[0]
  const markers = await fetch(base + '/api/markers', { headers: { Cookie: cookie } })
  assert.equal(markers.status, 200)
  assert.deepEqual(await markers.json(), [])
  const backup = JSON.stringify({ type: 'backup', version: 2, markers: [{ id: 1, lat: 52, lng: 5, label: 'Large', description: 'x'.repeat(3 * 1024 * 1024) }] })
  assert.equal((await fetch(base + '/api/backup/restore', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: backup })).status, 200)
  console.log('Production HTTP smoke check passed: HTML/assets, caching, referrer policy, body limits, CSP, secure auth cookie, protected API and JSON 404.')
} finally {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
}
