// Travel photos on the server (utils/photos.js): upload behind the login, a place keeps the path,
// share links show only their own places' photos, unused files go after a day.
import test, { before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import bcrypt from 'bcryptjs'
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.MAPPER_DB_PATH = ':memory:'
process.env.PHOTO_DIR = mkdtempSync(join(tmpdir(), 'fernweh-photos-'))
delete process.env.AUTH_PROXY_SECRET
const { default: db } = await import('../db.js')
const { users, auth } = await import('../accounts.js')
const { mountAccount } = await import('../kit/http.js')
const { hashPassword } = await import('../kit/auth.js')
const { prunePhotos } = await import('../utils/photos.js')
const app = express()
app.use(express.json())
app.use((req, _res, next) => { req.body ??= {}; next() }) // as server.js
mountAccount(app, { auth, users, protect: ['/api/me'] })
for (const [path, file] of [['markers', 'markers'], ['photos', 'photos'], ['public/share', 'publicShare']]) app.use('/api/' + path, (await import('../routes/' + file + '.js')).default)
app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }))

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)])
let server, origin, cookie, passwordHash
before(async () => {
  server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  origin = `http://127.0.0.1:${server.address().port}`
  passwordHash = await hashPassword('test password')
})
after(async () => {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  db.close()
  rmSync(process.env.PHOTO_DIR, { recursive: true, force: true })
})
beforeEach(async () => {
  db.exec('DELETE FROM share_links; DELETE FROM markers; DELETE FROM users')
  users.createUser({ username: 'felix', displayName: 'Felix', passwordHash })
  const res = await fetch(origin + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'felix', password: 'test password' }) })
  cookie = `fernweh_session=${res.headers.get('set-cookie').match(/fernweh_session=([^;]+)/)[1]}`
})
const upload = (body, type = 'image/jpeg', headers = { Cookie: cookie }) => fetch(origin + '/api/photos', { method: 'POST', headers: { 'Content-Type': type, ...headers }, body })
const json = (path, method, body) => fetch(origin + '/api/' + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) }).then(r => r.json())

test('a photo is uploaded behind the login, kept by a place and shown from the server', async () => {
  assert.equal((await upload(JPEG, 'image/jpeg', {})).status, 401)
  assert.equal((await upload(Buffer.from('not a picture at all'))).status, 400)
  const res = await upload(JPEG)
  assert.equal(res.status, 201)
  const { url } = await res.json()
  assert.match(url, /^\/api\/photos\/[\w-]+\.jpg$/)

  const place = await json('markers', 'POST', { lat: 38.7, lng: -9.1, label: 'Lissabon', image_url: url })
  assert.equal(place.image_url, url)
  // Somebody else's path or a folder is not a photo of ours
  for (const image_url of ['/api/photos/../mapper.db', '/etc/passwd', 'javascript:alert(1)']) {
    assert.ok((await json('markers', 'POST', { lat: 1, lng: 1, image_url })).error, image_url)
  }

  const shown = await fetch(origin + url, { headers: { Cookie: cookie } })
  assert.equal(shown.status, 200)
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), JPEG)
  assert.equal((await fetch(origin + url)).status, 401)
})

test('a share link shows the photos of its own places only, with the key when it has a password', async () => {
  const mine = (await (await upload(JPEG)).json()).url
  const other = (await (await upload(JPEG)).json()).url
  const shared = await json('markers', 'POST', { lat: 38.7, lng: -9.1, label: 'Lissabon', image_url: mine })
  await json('markers', 'POST', { lat: 41.1, lng: -8.6, label: 'Porto', image_url: other })
  db.prepare("INSERT INTO share_links (token, filter_json) VALUES ('open', ?)").run(JSON.stringify({ markers: [shared.id] }))
  db.prepare("INSERT INTO share_links (token, filter_json, password_hash) VALUES ('locked', ?, ?)").run(JSON.stringify({ markers: [shared.id] }), bcrypt.hashSync('share password', 4))

  const data = await (await fetch(origin + '/api/public/share/open/data')).json()
  const file = mine.split('/').pop()
  assert.equal(data.markers[0].image_url, `/api/public/share/open/photos/${file}`)
  assert.equal((await fetch(origin + data.markers[0].image_url)).status, 200)
  assert.equal((await fetch(origin + `/api/public/share/open/photos/${other.split('/').pop()}`)).status, 404)

  const locked = await (await fetch(origin + '/api/public/share/locked/data', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'share password' }) })).json()
  assert.match(locked.markers[0].image_url, /\?k=[\w-]+$/)
  assert.equal((await fetch(origin + locked.markers[0].image_url)).status, 200)
  assert.equal((await fetch(origin + `/api/public/share/locked/photos/${file}`)).status, 404)
  assert.equal((await fetch(origin + `/api/public/share/locked/photos/${file}?k=wrongwrongwrongwrongwron`)).status, 404)
})

test('photos no place names any more are removed after a day', async () => {
  const kept = (await (await upload(JPEG)).json()).url.split('/').pop()
  await json('markers', 'POST', { lat: 1, lng: 1, image_url: `/api/photos/${kept}` })
  const fresh = (await (await upload(JPEG)).json()).url.split('/').pop()
  const old = 'oldoldoldoldold1.jpg'
  writeFileSync(join(process.env.PHOTO_DIR, old), JPEG)
  const yesterday = new Date(Date.now() - 2 * 86_400_000)
  for (const f of [kept, old]) utimesSync(join(process.env.PHOTO_DIR, f), yesterday, yesterday)
  prunePhotos(db)
  const left = readdirSync(process.env.PHOTO_DIR)
  assert.ok(left.includes(kept))
  assert.ok(left.includes(fresh)) // just uploaded, its place may still be in the editor
  assert.ok(!left.includes(old))
})
