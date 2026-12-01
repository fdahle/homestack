// Garmin Connect for Puls, through the unofficial API (garminconnect-js; tried out in
// dev/garmin-spike). Garmin is a bonus: when it breaks, Puls keeps working and says so.
//
//   - Login once in the settings: email + password (+ the MFA code, if Garmin asks). Only the
//     OAuth tokens are kept, encrypted with GARMIN_SECRET; never the password.
//   - The tokens renew themselves: the access token lasts about a day, the refresh token 30 days
//     and starts over with every renewal, so a sync every few hours keeps them alive.
//   - Every SYNC_HOURS the server asks for the days since the last good sync (at least 3, at most
//     30, garmin-sync.js) and on "Jetzt abgleichen".
//   - The library fetches Garmin's OAuth consumer key from garth's S3 bucket on login and renewal.
//     Puls keeps a copy (settings) and serves it from there, so the bucket can go away.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Garmin, GarminAuthError, GarminClient, GarminRateLimitError } from 'garminconnect-js';
import { BadRequest } from './kit/errors.js';
import { localDate } from './db.js';
import { syncGarmin } from './garmin-sync.js';

const CONSUMER_URL = 'https://thegarth.s3.amazonaws.com/oauth_consumer.json';
const MFA_MINUTES = 10;
const MAX_DAYS = 30;

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// --- tokens at rest: AES-256-GCM with a key from GARMIN_SECRET ---

const keyOf = (secret) => createHash('sha256').update(`puls-garmin:${secret}`).digest();
export function seal(secret, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}
export function unseal(secret, text) {
  const raw = Buffer.from(String(text), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', keyOf(secret), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
}

// users: the kit's store (settings); puls: the Puls store. Client/Api/fetch only for tests.
export function createGarmin({ users, puls, secret = process.env.GARMIN_SECRET, Client = GarminClient, Api = Garmin, fetchImpl = globalThis.fetch, now = () => new Date(), log = console }) {
  // The key is only as strong as the secret (SHA-256 of it, no stretching): one from
  // `openssl rand -hex 32` is; a short word could be guessed from a copy of the database.
  if (secret && String(secret).length < 32) log.warn('GARMIN_SECRET is short: make one with `openssl rand -hex 32` (then log in to Garmin again in the settings).');
  const get = (key) => users.getSetting(`garmin.${key}`) || '';
  const set = (key, value) => users.setSetting(`garmin.${key}`, value);

  // status: { email, lastOk, lastTry, error, errorAt, needsLogin, result }
  const readStatus = () => {
    try {
      return JSON.parse(get('status') || '{}');
    } catch {
      return {};
    }
  };
  const writeStatus = (changes) => set('status', JSON.stringify({ ...readStatus(), ...changes }));

  const tokenStore = {
    async load() {
      const sealed = get('tokens');
      if (!sealed || !secret) return null;
      try {
        return unseal(secret, sealed);
      } catch {
        log.warn('Garmin: the saved tokens can\'t be read (GARMIN_SECRET changed?): log in again in the settings.');
        return null;
      }
    },
    async save(tokens) {
      set('tokens', seal(secret, tokens));
    },
    async clear() {
      set('tokens', '');
    },
  };

  // Every request goes through here: the consumer key comes from Puls's own copy
  async function garminFetch(input, init) {
    const url = typeof input === 'string' ? input : input.url;
    if (url === CONSUMER_URL) {
      const copy = get('consumer');
      if (copy) return new Response(copy, { headers: { 'content-type': 'application/json' } });
      const res = await fetchImpl(input, init);
      if (res.ok) set('consumer', await res.clone().text());
      return res;
    }
    return fetchImpl(input, init);
  }

  const newClient = () => new Client({ tokenStore, fetchImpl: garminFetch, timeoutMs: 20_000 });

  // --- login (two steps when Garmin asks for a code) ---

  let pending = null; // { mfaState, email, until }

  function loginError(err) {
    if (err instanceof GarminRateLimitError) return new BadRequest('garmin_rate_limited');
    if (err instanceof GarminAuthError) return new BadRequest('garmin_login_failed');
    log.warn(`Garmin login: ${err.message}`);
    return new BadRequest('garmin_unreachable');
  }

  function connected(email) {
    pending = null;
    writeStatus({ email, needsLogin: false, error: null, errorAt: null, connectedAt: now().toISOString() });
    // The first sync goes back the full 30 days
    sync({ full: true }).catch(() => {});
  }

  async function login(email, password) {
    if (!secret) throw new BadRequest('garmin_no_secret');
    if (typeof email !== 'string' || !email.includes('@') || email.length > 200) throw new BadRequest('bad_email');
    if (typeof password !== 'string' || !password || password.length > 1000) throw new BadRequest('bad_password');
    let result;
    try {
      result = await newClient().login(email.trim(), password);
    } catch (err) {
      throw loginError(err);
    }
    if (result?.state === 'mfa_required') {
      pending = { mfaState: result.mfaState, email: email.trim(), until: now().getTime() + MFA_MINUTES * 60_000 };
      return { mfa: true };
    }
    connected(email.trim());
    return { mfa: false };
  }

  async function finishLogin(code) {
    if (!pending || pending.until < now().getTime()) {
      pending = null;
      throw new BadRequest('garmin_mfa_expired');
    }
    if (typeof code !== 'string' || !/^\s*\d{4,10}\s*$/.test(code)) throw new BadRequest('garmin_bad_code');
    try {
      await newClient().resumeLogin(pending.mfaState, code.trim());
    } catch (err) {
      throw loginError(err);
    }
    connected(pending.email);
  }

  // Forget the tokens; what came from Garmin stays
  function logout() {
    pending = null;
    set('tokens', '');
    writeStatus({ needsLogin: false, error: null, errorAt: null, email: null });
  }

  // --- syncing ---

  let running = null;

  // full: the last 30 days (after a login); otherwise since the last good sync, at least 3 days
  function sync({ full = false } = {}) {
    running ??= (async () => {
      const status = readStatus();
      const today = localDate(now());
      const lastOk = status.lastOk ? localDate(new Date(status.lastOk)) : null;
      const earliest = addDays(today, -(MAX_DAYS - 1));
      let from = full || !lastOk ? earliest : addDays(lastOk < today ? lastOk : today, -2);
      if (from < earliest) from = earliest;
      writeStatus({ lastTry: now().toISOString() });
      try {
        const client = newClient();
        if (!(await client.loadTokens())) {
          writeStatus({ needsLogin: Boolean(status.email), error: status.email ? 'login' : null, errorAt: now().toISOString() });
          return null;
        }
        const result = await syncGarmin({ api: new Api(client), puls, from, to: today, now });
        writeStatus({ lastOk: now().toISOString(), error: null, errorAt: null, needsLogin: false, result });
        return result;
      } catch (err) {
        const error = err instanceof GarminAuthError ? 'login' : err instanceof GarminRateLimitError ? 'rate_limited' : 'failed';
        log.warn(`Garmin sync: ${err.message}`);
        writeStatus({ error, errorAt: readStatus().errorAt || now().toISOString(), needsLogin: error === 'login' });
        throw new BadRequest(`garmin_${error}`);
      }
    })().finally(() => {
      running = null;
    });
    return running;
  }

  // What the settings show (no tokens, no password)
  function status() {
    const s = readStatus();
    return {
      available: Boolean(secret),
      connected: Boolean(get('tokens')) && Boolean(secret),
      email: s.email || null,
      lastOk: s.lastOk || null,
      error: s.error || null,
      errorAt: s.errorAt || null,
      needsLogin: Boolean(s.needsLogin),
      syncing: Boolean(running),
      mfaPending: Boolean(pending && pending.until >= now().getTime()),
      result: s.result || null,
    };
  }

  // Every few hours, the first a minute after the start; skipped while nobody is logged in
  function start(hours = 3) {
    const tick = () => {
      if (!get('tokens') || !secret || readStatus().needsLogin) return;
      sync().catch(() => {});
    };
    setTimeout(tick, 60_000).unref();
    setInterval(tick, hours * 3_600_000).unref();
  }

  return { login, finishLogin, logout, sync, status, start };
}
