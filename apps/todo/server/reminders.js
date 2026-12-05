// Push reminders: a task with a reminder time pings then, and every morning at the hour you
// chose a summary of what's on Today (reminders and deadlines up to today, tasks back from
// waiting; web/src/lib/when.js), with how many are past their deadline.
// Each reminder goes out once; nothing goes out without a device signed up.

import webpush from 'web-push';
import { localDate, localTime } from './db.js';
import { isOverdue } from '../web/src/lib/when.js';

const CHECK_EVERY_MS = 60_000;
// After a restart, reminders this late still go out; older ones are skipped
const CATCH_UP_MS = 6 * 3600_000;
export const DEFAULT_DIGEST_HOUR = 8;
// How long one push service may take to answer
const SEND_TIMEOUT_MS = 15_000;

// A push endpoint is a URL the server will later POST to, so only accept the
// real browser push services (SSRF protection). Exact hosts or `.suffix` matches.
const PUSH_HOSTS = [
  'fcm.googleapis.com', // Chrome, Edge (Chromium), Opera, Samsung
  'android.googleapis.com', // legacy GCM endpoints
  '.push.services.mozilla.com', // Firefox
  '.notify.windows.com', // legacy Edge / Windows (WNS)
  'web.push.apple.com', // Safari
  '.push.apple.com',
];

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
  de: {
    due: (time) => `Fällig um ${time}`,
    today: (n) => (n === 1 ? 'Heute: 1 Aufgabe' : `Heute: ${n} Aufgaben`),
    overdue: (n) => `${n} überfällig`,
    test: 'Erinnerungen funktionieren 👋',
  },
  en: {
    due: (time) => `Due at ${time}`,
    today: (n) => (n === 1 ? 'Today: 1 task' : `Today: ${n} tasks`),
    overdue: (n) => `${n} overdue`,
    test: 'Reminders work 👋',
  },
};

// sendPush: for the tests, instead of the real push services
export function createReminders(store, { sendPush = (...args) => webpush.sendNotification(...args) } = {}) {
  let publicKey = null;
  const text = (lang = store.ownerLang()) => TEXT[lang] || TEXT.de;

  // The push services want a contact for whoever runs the server, a mailto: or https: address:
  // VAPID_SUBJECT, else To-do's own https address as the devices reach it (setOrigin). Apple's
  // refuses made-up ones like mailto:…@localhost, so reminders on iPhones and Macs need one of them.
  let keys = null;
  const subject = () => process.env.VAPID_SUBJECT || store.users.getSetting('push_origin') || 'mailto:todo@localhost';
  const applyKeys = () => webpush.setVapidDetails(subject(), keys.publicKey, keys.privateKey);

  // VAPID keys are made on the first start and kept in the database: nothing to configure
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
    publicKey = keys.publicKey;
  }

  // origin: where a logged-in device reached To-do ('https://tasks.example.org'); localhost and
  // plain http don't count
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

  // To every device at once; true when at least one got it. Expired subscriptions go.
  // A push service that doesn't answer is given up on after a while, so it can't hold up
  // the others or the next round.
  async function send(message) {
    const results = await Promise.allSettled(store.push.list().map(async (sub) => {
      try {
        await sendPush({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(message), { TTL: 6 * 3600, timeout: SEND_TIMEOUT_MS });
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) store.push.remove(sub.endpoint);
        else console.warn(`Push failed: ${err.message}`);
        throw err;
      }
    }));
    return results.some((r) => r.status === 'fulfilled');
  }

  const digestHour = () => {
    const value = store.users.getSetting('digest');
    if (value === 'off') return null;
    return value === null ? DEFAULT_DIGEST_HOUR : Number(value);
  };

  // What's due now: [{ key, message }]
  function due(now = new Date()) {
    if (!store.push.count()) return [];
    const out = [];
    const T = text();
    const lists = store.tasks.listNames();
    const from = new Date(now.getTime() - CATCH_UP_MS);
    for (const task of store.tasks.remindersBetween(`${localDate(from)}T${localTime(from)}`, `${localDate(now)}T${localTime(now)}`)) {
      const list = task.list_id ? lists.get(task.list_id) : '';
      const body = [T.due(task.due_time), list].filter(Boolean).join(' · ');
      out.push({ key: `task:${task.id}:${task.due_date}T${task.due_time}`, message: { title: task.title || '…', body, url: `/task/${task.id}`, tag: task.id } });
    }

    const today = localDate(now);
    const hour = digestHour();
    // From the hour on, for a few hours (not a 'today' summary in the evening)
    if (hour !== null && now.getHours() >= hour && now.getHours() < hour + 3) {
      // What Today shows: reminders and deadlines up to today, and what's back from waiting
      const open = store.tasks.todayTasks(today);
      if (open.length) {
        const overdue = open.filter((t) => isOverdue(t, today)).length;
        const titles = open.slice(0, 4).map((t) => t.title).join(', ');
        out.push({
          key: `digest:${today}`,
          message: { title: overdue ? `${T.today(open.length)} · ${T.overdue(overdue)}` : T.today(open.length), body: titles + (open.length > 4 ? ' …' : ''), url: '/', tag: 'digest' },
        });
      }
    }
    return out.filter((r) => !store.push.wasSent(r.key));
  }

  async function check() {
    const reminders = due();
    // Marked first: a slow push service must not get the same reminder twice from the next round
    for (const { key } of reminders) store.push.markSent(key);
    await Promise.allSettled(reminders.map(({ message }) => send(message)));
    store.push.pruneSent(new Date(Date.now() - 400 * 86_400_000).toISOString());
  }

  function start() {
    const run = () => check().catch((err) => console.error('Reminders:', err));
    setTimeout(run, 10_000);
    setInterval(run, CHECK_EVERY_MS).unref();
  }

  return { setup, setOrigin, subject, start, send, due, digestHour, publicKey: () => publicKey, testText: (lang) => text(lang).test };
}
