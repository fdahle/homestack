// Accounts and login, the homestack way (the design kit: server/kit/users.js, server/kit/auth.js):
// a user name and password per person, ADMIN_USER / ADMIN_PASSWORD for the first account, or
// the homestack login (Authelia, AUTH_PROXY_SECRET), which makes an account for each person the
// first time. Fernweh keeps one map: everyone who can sign in sees and changes all of it
// (AUTH_PROXY_USERS narrows who that is behind Authelia).
//
// Before, Fernweh had one owner with only a password (bcrypt), chosen on the first visit with a
// set-up code. That owner becomes the account ADMIN_USER (default "admin") with the same
// password: the first sign-in checks it the old way and stores it the kit's way.

import bcrypt from 'bcryptjs'
import db from './db.js'
import { createUserStore } from './kit/users.js'
import { createAuth } from './kit/auth.js'

// The old table: users (id, password_hash, session_version), no names, one row at most.
// Returns the owner's password hash (or null) and makes room for the kit's table.
function takeOldOwner() {
  const columns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name)
  if (!columns.length || columns.includes('username')) return null
  const owner = db.prepare('SELECT password_hash FROM users ORDER BY id LIMIT 1').get()
  db.exec('DROP TRIGGER IF EXISTS single_user; DROP TABLE users')
  return owner?.password_hash || null
}

const oldHash = takeOldOwner()
export const users = createUserStore(db)
if (oldHash && !users.countUsers()) {
  const username = (process.env.ADMIN_USER || 'admin').trim() || 'admin'
  users.createUser({ username, displayName: username, passwordHash: oldHash })
  console.log(`Fernweh now signs in with a user name: your password goes with "${username}" (ADMIN_USER).`)
}

export const auth = createAuth({
  users,
  // Not "mapper_token" (the old JWT cookie): an old cookie simply isn't a session any more
  cookie: 'fernweh_session',
  // Read on every request, so the tests can switch them
  proxySecret: () => process.env.AUTH_PROXY_SECRET || '',
  proxyUsers: () => process.env.AUTH_PROXY_USERS || '',
  verifyLegacy: (password, stored) => (/^\$2[aby]\$/.test(stored) && Buffer.byteLength(password) <= 72 ? bcrypt.compare(password, stored) : false),
})
