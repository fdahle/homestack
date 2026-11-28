// Sets a new password for an account (or creates it) and signs out all its devices.
// Usage: docker compose exec app node server/reset-password.js [name]   (or: npm run reset-password -- [name])
// Without a name: the only account there is, else ADMIN_USER (default "admin").
// Non-interactive: printf '%s\n' 'new password' | docker compose exec -T app node server/reset-password.js felix
// The settings (ADMIN_USER, MAPPER_DB_PATH, DATA_DIR) come from the environment, as for the server.
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'

// Typed characters go to a muted output so the password is not echoed.
let muted = false
const output = new Writable({ write(chunk, _encoding, callback) { if (!muted) process.stdout.write(chunk); callback() } })
const rl = createInterface({ input: process.stdin, output, terminal: !!process.stdin.isTTY })
rl.on('SIGINT', () => process.exit(130))
const lines = rl[Symbol.asyncIterator]()
async function ask(prompt) {
  process.stdout.write(prompt)
  muted = true
  const { value } = await lines.next()
  muted = false
  process.stdout.write('\n')
  return value ?? ''
}

const { users } = await import('./accounts.js')
const { hashPassword } = await import('./kit/auth.js')
const { default: db } = await import('./db.js')

const given = (process.argv[2] || '').trim()
const all = db.prepare('SELECT username FROM users ORDER BY id').all().map((u) => u.username)
const username = given || (all.length === 1 ? all[0] : (process.env.ADMIN_USER || 'admin').trim() || 'admin')

const password = await ask(`New password for "${username}" (at least 8 characters): `)
const repeated = process.stdin.isTTY ? await ask('Repeat the new password: ') : password
rl.close()
if (password !== repeated) {
  console.error('The passwords do not match. Nothing was changed.')
  process.exit(1)
}
if (password.length < 8) {
  console.error('The password must be at least 8 characters. Nothing was changed.')
  process.exit(1)
}

const hash = await hashPassword(password)
const user = users.getUserByName(username)
if (user) {
  users.updateUser(user.id, { passwordHash: hash })
  // The session token includes the password hash and the version: every device is signed out
  users.bumpSessionVersion(user.id)
} else {
  users.createUser({ username, displayName: username, passwordHash: hash })
}
db.close()
console.log(user ? `Password of "${username}" changed. All its devices have been signed out.` : `Account "${username}" created. Sign in with it.`)
