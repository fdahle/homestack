// Meeting reminders: a push to your devices a few minutes before an appointment with a time
// (your calendars and your own, not the apps: To-do reminds of its tasks itself), with the
// place and, for a Teams, Zoom, Meet or Webex meeting, a "Teilnehmen" button that opens the
// link. How many minutes before is a setting (store.push.minutes(), 'off' for none). Each one
// goes out once; nothing goes out without a device signed up.
//
// Push as in To-do and Start (their reminders.js / morning.js): VAPID keys made on the first
// start and kept in the settings table; only the browsers' own push services are accepted.

import webpush from 'web-push';
import { eventsBetween } from './events.js';

const CHECK_EVERY_MS = 60_000;
const SEND_TIMEOUT_MS = 15_000;

const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', '.push.services.mozilla.com', '.notify.windows.com', 'web.push.apple.com', '.push.apple.com'];
export function isValidPushEndpoint(endpoint) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.some((h) => (h.startsWith('.') ? host.endsWith(h) : host === h));
}

const TEXT = {
  de: { in: (n) => `in ${n} Min.`, at: (time) => `um ${time}`, join: 'Teilnehmen', test: 'Erinnerungen funktionieren 👋' },
  en: { in: (n) => `in ${n} min`, at: (time) => `at ${time}`, join: 'Join', test: 'Reminders work 👋' },
};

const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// 'YYYY-MM-DDTHH:MM' in the server's zone → Date
const atLocal = (stamp) => new Date(`${stamp}:00`);

// events: eventsBetween()'s. The ones to remind of now: with a time, from a calendar or your
// own, starting within `minutes` from now (not already begun). → [{ key, message }]
export function dueReminders(events, { now = new Date(), minutes, lang = 'de' }) {
  const T = TEXT[lang] || TEXT.de;
  const out = [];
  for (const e of events) {
    if (e.all_day || e.source?.type === 'app') continue;
    const start = atLocal(e.start);
    const left = (start - now) / 60_000;
    if (!(left > 0 && left <= minutes)) continue;
    const time = e.start.slice(11, 16);
    out.push({
      key: `meeting:${e.uid}`,
      message: {
        title: e.title,
        body: [`${T.in(Math.max(1, Math.round(left)))} · ${T.at(time)}`, e.location].filter(Boolean).join(' · '),
        url: `/?day=${e.start.slice(0, 10)}&event=${encodeURIComponent(e.uid)}`,
        tag: `meeting:${e.uid}`,
        ...(e.meeting && { join: e.meeting, joinLabel: T.join }),
      },
    });
  }
  return out;
}

// store: openDatabase(); feeds, own: as for eventsBetween; lang() → the owner's language
export function createReminders({ store, feeds, own, lang = () => 'de', sendPush = (...a) => webpush.sendNotification(...a), log = console }) {
  let keys = null;
  const subject = () => process.env.VAPID_SUBJECT || store.users.getSetting('push_origin') || 'mailto:calendar@localhost';
  const applyKeys = () => webpush.setVapidDetails(subject(), keys.publicKey, keys.privateKey);

  function setup() {
    try {
      keys = JSON.parse(store.users.getSetting('vapid'));
    } catch {
      // none yet
    }
    if (!keys) {
      keys = webpush.generateVAPIDKeys();
      store.users.setSetting('vapid', JSON.stringify(keys));
    }
    applyKeys();
  }

  // Where a device reached Calendar (https only): the push services' contact, unless VAPID_SUBJECT says
  function setOrigin(origin) {
    let url;
    try {
      url = new URL(origin);
    } catch {
      return;
    }
    if (url.protocol !== 'https:' || url.hostname === 'localhost' || url.origin === store.users.getSetting('push_origin')) return;
    store.users.setSetting('push_origin', url.origin);
    if (keys && !process.env.VAPID_SUBJECT) applyKeys();
  }

  // To every device; true when at least one got it. Expired subscriptions go.
  async function send(message) {
    const results = await Promise.allSettled(store.push.list().map(async (sub) => {
      try {
        await sendPush({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(message), { TTL: 30 * 60, timeout: SEND_TIMEOUT_MS });
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) store.push.remove(sub.endpoint);
        else log.warn(`Push failed: ${err.message}`);
        throw err;
      }
    }));
    return results.some((r) => r.status === 'fulfilled');
  }

  let checking = false;
  async function check(now = new Date()) {
    const minutes = store.push.minutes();
    if (checking || minutes === null || !store.push.count()) return 0;
    checking = true;
    try {
      const tomorrow = new Date(now.getTime() + 86_400_000);
      const { events } = await eventsBetween({ store, feeds, own, targets: {}, from: isoDay(now), to: isoDay(tomorrow), mode: 'all' });
      let sent = 0;
      for (const { key, message } of dueReminders(events, { now, minutes, lang: lang() })) {
        if (store.push.wasSent(key)) continue;
        // Marked once it reached a device: a failed round tries again a minute later
        if (await send(message)) {
          store.push.markSent(key);
          sent++;
        }
      }
      store.push.pruneSent(new Date(now.getTime() - 30 * 86_400_000).toISOString());
      return sent;
    } finally {
      checking = false;
    }
  }

  function start() {
    const run = () => check().catch((err) => log.error('Reminders:', err));
    setTimeout(run, 15_000).unref?.();
    setInterval(run, CHECK_EVERY_MS).unref?.();
  }

  return { setup, setOrigin, start, send, check, publicKey: () => keys?.publicKey ?? null, testText: (l) => (TEXT[l] || TEXT.de).test };
}
