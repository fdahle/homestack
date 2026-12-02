import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GarminAuthError } from 'garminconnect-js';
import { openDatabase } from './db.js';
import { createGarmin, seal, unseal } from './garmin.js';
import { datesFrom, sportFor, syncGarmin, toDays, toSession, toWeights } from './garmin-sync.js';

// --- made-up answers in Garmin's shapes (the field names from dev/garmin-spike) ---

const activity = (id, start, typeKey, fields = {}) => ({
  activityId: id, startTimeLocal: start, activityType: { typeKey }, activityName: 'Abendlauf', duration: 2712.4, distance: 7034.2, averageHR: 148.6, calories: 512.3, ...fields,
});

function fakeApi({ activities = [], fail = {} } = {}) {
  const called = [];
  const answer = (name, value) => (...args) => {
    called.push(name);
    if (fail[name]) return Promise.reject(fail[name]);
    return Promise.resolve(typeof value === 'function' ? value(...args) : value);
  };
  return {
    called,
    getCaloriesDaily: answer('calories', [{ calendarDate: '2026-11-29', active: 640, resting: 2036, total: 2676 }, { calendarDate: '2026-11-30', active: 55, resting: 999, total: 1054 }]),
    getRhrDaily: answer('rhr', [{ calendarDate: '2026-11-29', value: 51 }]),
    getDailySteps: answer('steps', [{ calendarDate: '2026-11-29', totalSteps: 11200, totalDistance: 8400, stepGoal: 8000 }]),
    getHrvDataRange: answer('hrv', { hrvSummaries: [{ calendarDate: '2026-11-30', lastNightAvg: 34, weeklyAvg: 38, status: 'UNBALANCED' }] }),
    getBodyBattery: answer('bb', [{ date: '2026-11-29', bodyBatteryValuesArray: [[1, 70], [2, 15], [3, 40]] }]),
    getWeighIns: answer('weights', { dailyWeightSummaries: [{ summaryDate: '2026-11-29', latestWeight: { weight: 75420 } }, { summaryDate: '2026-11-28', latestWeight: { weight: 75800 } }] }),
    getActivitiesByDate: answer('activities', activities),
    getUserSummary: answer('summary', (date) => (date === '2026-11-30' ? { totalSteps: 5255, activeKilocalories: 55, bmrKilocalories: 999, averageStressLevel: 26, lastSyncTimestampGMT: '2026-11-30T10:47:00.0' } : {})),
    getSleepData: answer('sleep', (date) => (date === '2026-11-30' ? { dailySleepDTO: { sleepTimeSeconds: 24000, sleepScores: { overall: { value: 76 } } } } : null)),
  };
}

test('activities become sessions in your sports; unknown types get a sport of their own', () => {
  const s = toSession(activity(123456789012, '2026-11-29 18:31:07', 'trail_running'));
  assert.deepEqual(s, {
    garmin_id: '123456789012', date: '2026-11-29', time: '18:31', minutes: 45, distance_m: 7034, avg_hr: 149, kcal: 512, note: 'Abendlauf',
    sport: { name: 'Laufen', icon: '🏃' },
  });
  assert.deepEqual(sportFor('stand_up_paddleboarding'), { name: 'Stand up paddleboarding', icon: '🏅' });
  assert.deepEqual(sportFor(undefined), { name: 'Sport', icon: '🏅' });
  assert.equal(toSession(activity(1, '2026-11-29 07:00:00', 'yoga', { distance: 0, averageHR: null })).distance_m, null);
});

test('daily values: the per-day summary first, the range answers to fill in, nothing made up', () => {
  const api = fakeApi();
  const days = toDays(['2026-11-29', '2026-11-30'], {
    calories: [{ calendarDate: '2026-11-29', active: 640, resting: 2036 }],
    rhr: [{ calendarDate: '2026-11-29', value: 51 }],
    bodyBattery: [{ date: '2026-11-29', bodyBatteryValuesArray: [[1, 70], [2, 15], [3, 40]] }],
  }, { '2026-11-30': { summary: { activeKilocalories: 55, bmrKilocalories: 999, lastSyncTimestampGMT: '2026-11-30T10:47:00.0' }, sleep: { dailySleepDTO: { sleepTimeSeconds: 24000, sleepScores: { overall: { value: 76 } } } } } });
  assert.deepEqual(days.get('2026-11-29'), {
    steps: null, active_kcal: 640, resting_kcal: 2036, sleep_min: null, sleep_score: null, hrv: null, hrv_status: null, rhr: 51, bb_high: 70, bb_low: 15, stress: null, as_of: null,
  });
  const today = days.get('2026-11-30');
  assert.equal(today.active_kcal, 55);
  assert.equal(today.sleep_min, 400);
  assert.equal(today.as_of, '2026-11-30T10:47:00.000Z');
  assert.ok(api);
  assert.deepEqual(toWeights({ dailyWeightSummaries: [{ summaryDate: '2026-11-29', latestWeight: { weight: 75420 } }, { summaryDate: 'x', latestWeight: { weight: 1 } }] }), [{ date: '2026-11-29', kg: 75.4 }]);
  assert.deepEqual(datesFrom('2026-11-29', '2026-12-01'), ['2026-11-29', '2026-11-30', '2026-12-01']);
});

test('a sync writes days, sessions once, and weights only where you did not weigh yourself', async () => {
  const store = openDatabase(':memory:');
  const puls = store.puls;
  const at = '2026-11-28T08:00:00.000Z';
  puls.write([{ kind: 'measurement', id: crypto.randomUUID(), patch: { date: '2026-11-28', kind: 'weight', value: 76.1, source: 'manual', created_at: at, updated_at: at } }]);
  puls.write([{ kind: 'sport', id: crypto.randomUUID(), patch: { name: 'laufen', icon: '🏃', position: 1, created_at: at, updated_at: at } }]);

  const api = fakeApi({ activities: [activity(111, '2026-11-29 18:31:07', 'running'), activity(222, '2026-11-30 07:00:00', 'strength_training', { distance: null })] });
  const result = await syncGarmin({ api, puls, from: '2026-11-29', to: '2026-11-30' });
  assert.deepEqual(result, { days: 2, sessions: 2, weights: 1, failed: 0 });

  const sessions = puls.live('session', '1');
  const sports = puls.live('sport', '1');
  assert.equal(sports.length, 2); // "laufen" reused (any case), "Gym" made
  assert.ok(sports.some((s) => s.name === 'Gym' && s.icon === '🏋️'));
  assert.ok(sessions.every((s) => s.source === 'garmin'));
  assert.equal(puls.dayOn('2026-11-30').sleep_min, 400);
  assert.equal(puls.live('day', '1')[0].raw, undefined); // devices don't get Garmin's raw answers
  const weights = puls.live('measurement', '1').sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(weights.map((w) => [w.date, w.value, w.source]), [['2026-11-28', 76.1, 'manual'], ['2026-11-29', 75.4, 'garmin']]);

  // Again, after you deleted one of the sessions: nothing comes twice, the deleted one stays deleted
  const gym = sessions.find((s) => s.garmin_id === '222');
  puls.write([{ kind: 'session', id: gym.id, patch: { deleted_at: at, updated_at: at } }]);
  const again = await syncGarmin({ api, puls, from: '2026-11-29', to: '2026-11-30' });
  assert.equal(again.sessions, 0);
  assert.equal(again.weights, 0);
  assert.equal(puls.live('session', '1').length, 1);

  // Devices can't write Garmin's days
  const r = puls.sync({ since: 0, changes: [{ kind: 'day', id: '2026-11-30', patch: { steps: 1 } }, { kind: 'day', id: crypto.randomUUID(), patch: { steps: 1 } }] });
  assert.deepEqual(r.rejected.map((x) => x.error), ['bad_id', 'read_only']);
  assert.equal(puls.dayOn('2026-11-30').steps, 5255);
});

test('a sync where everything fails says why; one failing call doesn\'t stop the rest', async () => {
  const { puls } = openDatabase(':memory:');
  const expired = new GarminAuthError('expired');
  const all = Object.fromEntries(['calories', 'rhr', 'steps', 'hrv', 'bb', 'weights', 'activities', 'summary', 'sleep'].map((k) => [k, expired]));
  await assert.rejects(syncGarmin({ api: fakeApi({ fail: all }), puls, from: '2026-11-30', to: '2026-11-30' }), GarminAuthError);
  const some = await syncGarmin({ api: fakeApi({ fail: { hrv: new Error('500') } }), puls, from: '2026-11-30', to: '2026-11-30' });
  assert.equal(some.failed, 1);
  assert.equal(some.days, 1);
});

// --- the connection ---

const TOKENS = { oauth1: { oauth_token: 'o1', oauth_token_secret: 's1' }, oauth2: { access_token: 'a', refresh_token: 'r', expires_at: 2e9, refresh_token_expires_at: 2e9 } };
const CONSUMER_URL = 'https://thegarth.s3.amazonaws.com/oauth_consumer.json';

class FakeClient {
  static logins = [];
  constructor({ tokenStore, fetchImpl }) {
    this.tokenStore = tokenStore;
    this.fetchImpl = fetchImpl;
  }
  async login(email, password) {
    FakeClient.logins.push(email);
    await this.fetchImpl(CONSUMER_URL); // as the library does
    if (password === 'wrong') throw new GarminAuthError('401');
    if (email.startsWith('mfa')) return { state: 'mfa_required', mfaState: { flow: 'mobile', ticket: 't' } };
    await this.tokenStore.save(TOKENS);
    return { state: 'success', ...TOKENS };
  }
  async resumeLogin(state, code) {
    assert.deepEqual(state, { flow: 'mobile', ticket: 't' });
    if (code !== '123456') throw new GarminAuthError('bad code');
    await this.tokenStore.save(TOKENS);
  }
  async loadTokens() {
    return Boolean(await this.tokenStore.load());
  }
}

function connection({ secret = 'test-secret', api = fakeApi() } = {}) {
  const store = openDatabase(':memory:');
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(url);
    return new Response('{"consumer_key":"k","consumer_secret":"s"}', { headers: { 'content-type': 'application/json' } });
  };
  const garmin = createGarmin({
    users: store.users, puls: store.puls, secret, Client: FakeClient, Api: function Api() { return api; }, fetchImpl,
    now: () => new Date('2026-11-30T12:00:00Z'), log: { warn() {} },
  });
  return { store, garmin, fetched };
}

test('tokens are kept sealed; another secret cannot read them', () => {
  const sealed = seal('one', TOKENS);
  // Base64 has no quotes, so the tokens' JSON ("o1") can't hide in it by chance, unlike two letters
  assert.ok(!sealed.includes('"o1"') && !sealed.includes('oauth'));
  assert.deepEqual(unseal('one', sealed), TOKENS);
  assert.throws(() => unseal('two', sealed));
});

test('login, with and without MFA; the consumer key is fetched once and kept', async () => {
  const { store, garmin, fetched } = connection();
  await assert.rejects(garmin.login('me@example.org', 'wrong'), { code: 'garmin_login_failed' });
  assert.equal(garmin.status().connected, false);

  assert.deepEqual(await garmin.login('mfa@example.org', 'pw'), { mfa: true });
  assert.equal(garmin.status().mfaPending, true);
  await assert.rejects(garmin.finishLogin('000000'), { code: 'garmin_login_failed' });
  await garmin.finishLogin(' 123456 ');
  const status = garmin.status();
  assert.equal(status.connected, true);
  assert.equal(status.email, 'mfa@example.org');
  assert.equal(status.mfaPending, false);
  // The password is nowhere; the tokens only sealed
  const settings = store.db.prepare("SELECT key, value FROM settings WHERE key LIKE 'garmin.%'").all();
  assert.ok(settings.every((s) => s.value !== 'pw' && !s.value.includes('"pw"') && !s.value.includes('"o1"') && !s.value.includes('oauth')));
  assert.equal(fetched.filter((u) => u === CONSUMER_URL).length, 1); // the second login used the copy

  await garmin.sync();
  assert.ok(garmin.status().lastOk);
  garmin.logout();
  assert.equal(garmin.status().connected, false);
});

test('without GARMIN_SECRET there is no login; an expired login pauses the sync', async () => {
  const off = connection({ secret: '' });
  assert.equal(off.garmin.status().available, false);
  await assert.rejects(off.garmin.login('me@example.org', 'pw'), { code: 'garmin_no_secret' });

  const all = Object.fromEntries(['calories', 'rhr', 'steps', 'hrv', 'bb', 'weights', 'activities', 'summary', 'sleep'].map((k) => [k, new GarminAuthError('expired')]));
  const { garmin } = connection({ api: fakeApi({ fail: all }) });
  await garmin.login('me@example.org', 'pw');
  await garmin.sync().catch(() => {}); // the first sync after the login
  await assert.rejects(garmin.sync(), { code: 'garmin_login' });
  const status = garmin.status();
  assert.equal(status.needsLogin, true);
  assert.equal(status.error, 'login');
  assert.ok(status.errorAt);
});
