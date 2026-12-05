// Copied from kit/server/auth.js by kit/sync.mjs. Change it there, not here.
// Login for a homestack app, in one of two ways:
//
// - Its own accounts (the default): username and password, a long-lived signed cookie.
//   The first account comes from ADMIN_USER/ADMIN_PASSWORD on the first start.
// - Behind a login proxy such as Authelia (AUTH_PROXY_SECRET set): nginx asks the proxy,
//   then passes the user in Remote-User and the shared secret in X-Auth-Proxy-Secret.
//   Requests without the right secret get nothing, so whatever else reaches the port
//   can't claim to be someone. A user seen for the first time gets a local account.

import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { isIPv6 } from 'node:net';
import { promisify } from 'node:util';

const MAX_AGE_MS = 400 * 24 * 3600_000; // the longest browsers allow
// Longer passwords are refused before scrypt sees them: hashing a megabyte costs real time and memory
export const MAX_PASSWORD_LENGTH = 1024;
const scryptAsync = promisify(scrypt);

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('base64url');
  return `scrypt$${salt}$${(await scryptAsync(String(password), salt, 32)).toString('base64url')}`;
}

async function verifyPassword(password, stored) {
  const [, salt, hash] = String(stored).split('$');
  const expected = Buffer.from(hash || '', 'base64url');
  if (!salt || expected.length !== 32) return false;
  return timingSafeEqual(await scryptAsync(String(password ?? ''), salt, 32), expected);
}

// Checked against for a name that has no account, so a wrong name costs as long as a wrong password
const DUMMY_HASH = `scrypt$${randomBytes(16).toString('base64url')}$${randomBytes(32).toString('base64url')}`;

// The address login attempts are counted under. One IPv6 connection usually holds a whole /64,
// so per full address someone could simply take the next one for every guess.
export function clientKey(ip = '') {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  const address = String(ip).split('%')[0];
  if (!isIPv6(address)) return String(ip);
  const groups = (part) => (part ? part.split(':') : []);
  const size = (list) => list.reduce((n, group) => n + (group.includes('.') ? 2 : 1), 0);
  const [head, tail = []] = address.split('::').map(groups);
  const full = [...head, ...Array(8 - size(head) - size(tail)).fill('0'), ...tail];
  return `${full.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':')}::/64`;
}

const sameString = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k !== name) continue;
    try {
      return decodeURIComponent(v.join('='));
    } catch {
      return null;
    }
  }
  return null;
}

export class LoginLimitError extends Error {
  constructor(until) {
    super('Too many login attempts');
    this.retryAt = new Date(until).toISOString();
  }
}

// users: from createUserStore(). cookie: the session cookie's name, e.g. 'checkpoint_session'.
// proxySecret / proxyUsers: AUTH_PROXY_SECRET / AUTH_PROXY_USERS in the app's own .env, falling
// back to HOMESTACK_AUTH_PROXY_SECRET / HOMESTACK_AUTH_PROXY_USERS from homestack.env so all apps
// behind one Authelia can share one setup and an app's .env can still override it.
// proxyUsers (comma-separated names) says who may come in: every app keeps one library, so set it
// to your login behind a shared Authelia. Empty lets nobody in through the proxy (a rule in Authelia
// that is too wide, or a homestack.env that didn't load, mustn't open the app to everyone);
// `*` lets in whoever the proxy lets through.
// proxySecret and proxyUsers may be functions, read on every request (tests switch them).
// verifyLegacy(password, storedHash) → bool: for an app that had its own password hashes before
// (Fernweh: bcrypt). A hash that isn't the kit's own is checked with it, and after a login that
// passes, stored again the kit's way.
export function createAuth({
  users,
  cookie,
  proxySecret = () => process.env.AUTH_PROXY_SECRET || process.env.HOMESTACK_AUTH_PROXY_SECRET || '',
  proxyUsers = () => process.env.AUTH_PROXY_USERS || process.env.HOMESTACK_AUTH_PROXY_USERS || '',
  verifyLegacy = null,
}) {
  const secretNow = () => String((typeof proxySecret === 'function' ? proxySecret() : proxySecret) || '');
  const allowedNow = () => new Set(String((typeof proxyUsers === 'function' ? proxyUsers() : proxyUsers) || '').split(',').map((n) => n.trim().toLowerCase()).filter(Boolean));
  let warnedNobody = false;
  const passwordMatches = async (password, stored) =>
    (String(stored).startsWith('scrypt$') ? verifyPassword(password, stored) : Boolean(verifyLegacy && (await verifyLegacy(String(password ?? ''), String(stored)))));
  // The token includes the session version (bumped on logout) and the password hash,
  // so logging out or changing the password ends that user's sessions on all devices.
  const sign = (user) =>
    createHmac('sha256', users.sessionSecret()).update(`session:${user.id}:${user.session_version}:${user.password_hash}`).digest('base64url');

  async function ensureAdmin() {
    if (secretNow() && !allowedNow().size) {
      console.error('AUTH_PROXY_SECRET is set but AUTH_PROXY_USERS (or HOMESTACK_AUTH_PROXY_USERS) is empty: nobody will get in. Set it to your login, or to * for everyone the proxy lets through.');
      warnedNobody = true;
    }
    if (users.countUsers()) return;
    if (secretNow()) return; // accounts appear with the first login through the proxy
    const password = process.env.ADMIN_PASSWORD;
    if (!password) {
      console.warn('No users yet. Set ADMIN_PASSWORD (and optionally ADMIN_USER) to create your account.');
      return;
    }
    const username = process.env.ADMIN_USER || 'admin';
    users.createUser({ username, displayName: username, passwordHash: await hashPassword(password) });
    console.log(`Created the account "${username}".`);
  }

  // --- guessing protection ---

  // Login attempts per client IP, per username and in total within a 15-minute window.
  // An attempt counts while it runs, so parallel requests can't slip past the limit;
  // a successful login takes its attempt back.
  const WINDOW_MS = 15 * 60_000;
  const MAX_ATTEMPTS = { ip: 20, user: 10, all: 200 };
  const attempts = new Map(); // key → { n, until }

  const attemptKeys = (username, ip) => [['ip', `ip:${clientKey(ip)}`],['user', `user:${username.toLowerCase().slice(0, 100)}`], ['all', 'all']];

  function checkAttempts(keys) {
    const t = Date.now();
    if (attempts.size > 10_000) for (const [k, a] of attempts) if (a.until <= t) attempts.delete(k);
    for (const [kind, key] of keys) {
      const a = attempts.get(key);
      if (a && a.until > t && a.n >= MAX_ATTEMPTS[kind]) throw new LoginLimitError(a.until);
    }
    for (const [, key] of keys) {
      let a = attempts.get(key);
      if (!a || a.until <= t) attempts.set(key, (a = { n: 0, until: t + WINDOW_MS }));
      a.n++;
    }
  }

  function forgiveAttempt(keys) {
    for (const [, key] of keys) {
      const a = attempts.get(key);
      if (a && a.n > 0) a.n--;
    }
  }

  async function login(username, password, ip) {
    // Only text, and nothing scrypt would chew on for long (mountAccount answers these with a 400 first)
    if (typeof username !== 'string' || typeof password !== 'string' || password.length > MAX_PASSWORD_LENGTH) return null;
    const name = username.trim();
    const keys = attemptKeys(name, ip);
    checkAttempts(keys);
    const user = users.getUserByName(name);
    if (!user) await verifyPassword(password, DUMMY_HASH);
    if (user && (await passwordMatches(password, user.password_hash))) {
      forgiveAttempt(keys);
      if (!user.password_hash.startsWith('scrypt$')) {
        users.updateUser(user.id, { passwordHash: await hashPassword(password) });
        return users.getUserByName(name);
      }
      return user;
    }
    await new Promise((r) => setTimeout(r, 1000)); // slow down guessing
    return null;
  }

  const checkPassword = (user, password) =>
    (typeof password === 'string' && password.length <= MAX_PASSWORD_LENGTH ? passwordMatches(password, user.password_hash) : Promise.resolve(false));

  function setSessionCookie(req, res, user) {
    res.cookie(cookie, `${user.id}.${sign(user)}`, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: MAX_AGE_MS });
  }

  function cookieUser(req) {
    const [id, token] = (readCookie(req, cookie) || '').split('.');
    const user = id && token ? users.getUser(Number(id)) : null;
    return user && sameString(token, sign(user)) ? user : null;
  }

  async function proxyUser(req) {
    const secret = req.get('x-auth-proxy-secret');
    const name = String(req.get('remote-user') || '').trim().slice(0, 100);
    if (!secret || !sameString(secret, secretNow()) || !name) return null;
    const allowed = allowedNow();
    if (!allowed.size) {
      if (!warnedNobody) console.error('AUTH_PROXY_SECRET is set but AUTH_PROXY_USERS (or HOMESTACK_AUTH_PROXY_USERS) is empty: nobody gets in. Set it to your login, or to * for everyone the proxy lets through.');
      warnedNobody = true;
      return null;
    }
    if (!allowed.has('*') && !allowed.has(name.toLowerCase())) return null;
    let user = users.getUserByName(name);
    if (!user) {
      const displayName = String(req.get('remote-name') || '').trim().slice(0, 80) || name;
      const passwordHash = await hashPassword(randomBytes(32).toString('hex'));
      // The first visit sends several requests at once: another one may have made the account
      // while this one was hashing. Then that account it is (and not a 500 for a taken name).
      user = users.getUserByName(name);
      if (!user) {
        try {
          users.createUser({ username: name, displayName, passwordHash });
          console.log(`Created the account "${name}" for a login through the proxy.`);
        } catch (err) {
          if (!users.getUserByName(name)) throw err;
        }
        user = users.getUserByName(name);
      }
    }
    return { ...user, via_proxy: true };
  }

  // Ends the session on every device of the user, not just this one
  function logout(req, res) {
    const user = cookieUser(req);
    if (user) users.bumpSessionVersion(user.id);
    res.clearCookie(cookie, { httpOnly: true, sameSite: 'lax', secure: req.secure });
  }

  async function requireLogin(req, res, next) {
    try {
      const viaProxy = Boolean(secretNow());
      const user = viaProxy ? await proxyUser(req) : cookieUser(req);
      if (!user) return res.status(viaProxy ? 403 : 401).json({ error: 'not_logged_in' });
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  }

  return { get viaProxy() { return Boolean(secretNow()); }, ensureAdmin, login, checkPassword, setSessionCookie, logout, requireLogin };
}
