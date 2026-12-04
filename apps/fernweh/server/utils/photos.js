// Travel photos kept on this server, next to the database: data/photos/<random>.jpg. A place's
// image_url is then /api/photos/<file> (behind the login) instead of an address elsewhere. The
// browser makes them small before they come (web/src/utils/photo.js); here only the type is checked.
//
// A share link shows them at /api/public/share/<token>/photos/<file>, for the places it shares;
// a link with a password adds ?k=, a key made from the link's password hash, since an <img> can't
// send the password. Files no place (and no place in the trash) names any more are removed after a day.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { OWN_PHOTO } from '../../shared/markers.js'

const serverDir = dirname(dirname(fileURLToPath(import.meta.url)))
// The folder: PHOTO_DIR, else photos/ next to the database (DATA_DIR or MAPPER_DB_PATH, as db.js)
export function photoDir(env = process.env) {
  if (env.PHOTO_DIR) return env.PHOTO_DIR
  const dbPath = env.MAPPER_DB_PATH
  if (dbPath && dbPath !== ':memory:') return join(dirname(dbPath), 'photos')
  return join(env.DATA_DIR || join(serverDir, '..', 'data'), 'photos')
}

export const MAX_PHOTO_BYTES = 15 * 1024 * 1024

export function imageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return null
}

// Stores the picture and returns the address a place keeps in image_url
export function savePhoto(buffer, dir = photoDir()) {
  const type = imageType(buffer)
  if (!type) throw Object.assign(new Error('Only JPEG, PNG or WebP pictures can be uploaded'), { status: 400 })
  mkdirSync(dir, { recursive: true })
  const file = `${randomBytes(12).toString('base64url')}.${type}`
  writeFileSync(join(dir, file), buffer)
  return `/api/photos/${file}`
}

// The file name in an image_url of our own, or null
export const photoFile = (url) => (typeof url === 'string' && OWN_PHOTO.test(url) ? url.slice('/api/photos/'.length) : null)
export const validPhotoFile = (file) => typeof file === 'string' && OWN_PHOTO.test(`/api/photos/${file}`)

// ?k= for a password-protected share link: tied to the link's password hash, so it ends with the password
export const shareKey = (passwordHash, file) => createHmac('sha256', passwordHash).update(file).digest('base64url').slice(0, 24)
export function shareKeyMatches(passwordHash, file, key) {
  const expected = Buffer.from(shareKey(passwordHash, file))
  const given = Buffer.from(String(key ?? ''))
  return given.length === expected.length && timingSafeEqual(given, expected)
}

// In a share's answer: our own photos as the link's address for them (the others stay as they are)
export function sharePhotoUrls(markers, link) {
  for (const marker of markers) {
    const file = photoFile(marker.image_url)
    if (!file) continue
    const key = link.password_hash ? `?k=${shareKey(link.password_hash, file)}` : ''
    marker.image_url = `/api/public/share/${encodeURIComponent(link.token)}/photos/${file}${key}`
  }
  return markers
}

// Removes photos nothing names any more (older than a day, so one just uploaded for a place
// still being edited stays). Returns the number removed.
export function prunePhotos(db, dir = photoDir(), now = Date.now()) {
  let files
  try { files = readdirSync(dir) } catch { return 0 }
  const used = new Set(db.prepare("SELECT image_url FROM markers WHERE image_url LIKE '/api/photos/%'").all().map((r) => photoFile(r.image_url)))
  for (const { snapshot } of db.prepare("SELECT snapshot FROM deleted_markers WHERE snapshot LIKE '%/api/photos/%'").all()) {
    try { used.add(photoFile(JSON.parse(snapshot).marker?.image_url)) } catch { /* a broken snapshot names nothing */ }
  }
  let removed = 0
  for (const file of files) {
    if (!validPhotoFile(file) || used.has(file)) continue
    try {
      if (now - statSync(join(dir, file)).mtimeMs < 86_400_000) continue
      unlinkSync(join(dir, file))
      removed++
    } catch { /* gone meanwhile */ }
  }
  return removed
}
