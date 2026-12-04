// Optional Web Push nudges for Puls (same VAPID + endpoint checks as To-do's reminders.js):
//   - Weigh-in day (morning, if no weight logged today)
//   - No training for N days (afternoon)
//   - Dinner not logged yet by chosen hour
//   - Habits still open by chosen evening hour
// Each nudge can be turned off individually, and at most MAX_PER_DAY (2) go out per day.

import webpush from 'web-push';
import { localDate } from './db.js';
import { addDays } from '../web/src/lib/training.js';
import { doneDates } from '../web/src/lib/habits.js';

const CHECK_EVERY_MS = 10 * 60_000;
const SEND_TIMEOUT_MS = 15_000;
export const MAX_PER_DAY = 2;

const PUSH_HOSTS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  '.push.services.mozilla.com',
  '.notify.windows.com',
  'web.push.apple.com',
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
    weighInTitle: 'Wiegetag',
    weighInBody: 'Kurz wiegen und eintragen?',
    noTrainingTitle: (days) => `Seit ${days} Tagen kein Training`,
    noTrainingBody: 'Ein kurzer Lauf, Gym oder ein Spaziergang zählt auch.',
    dinnerTitle: 'Abendessen eintragen?',
    dinnerBody: 'Heute ist noch kein Abendessen in Puls.',
    habitsTitle: (n) => (n === 1 ? 'Noch 1 Gewohnheit offen' : `Noch ${n} Gewohnheiten offen`),
    test: 'Puls-Hinweise funktionieren 👋',
  },
  en: {
    weighInTitle: 'Weigh-in day',
    weighInBody: 'Quick weigh-in today?',
    noTrainingTitle: (days) => `No training for ${days} days`,
    noTrainingBody: 'A short run, gym session or walk counts too.',
    dinnerTitle: 'Log dinner?',
    dinnerBody: 'No dinner logged in Puls yet today.',
    habitsTitle: (n) => (n === 1 ? '1 habit still open' : `${n} habits still open`),
    test: 'Puls nudges work 👋',
  },
};

// Days between two YYYY-MM-DD dates (b - a)
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function createNudges(store, { sendPush = (...args) => webpush.sendNotification(...args) } = {}) {
  let publicKey = null;
  let keys = null;
  const text = (lang = store.ownerLang()) => TEXT[lang] || TEXT.de;

  const subject = () => process.env.VAPID_SUBJECT || store.users.getSetting('push_origin') || 'mailto:puls@localhost';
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
    publicKey = keys.publicKey;
  }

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

  // What nudges should go out right now: [{ key, day, message }], capped at MAX_PER_DAY
  function due(now = new Date()) {
    if (!store.push.count()) return [];
    const today = localDate(now);
    const already = store.push.sentOn(today);
    const room = MAX_PER_DAY - already;
    if (room <= 0) return [];

    const cfg = store.nudges();
    const hour = now.getHours();
    const dow = now.getDay();
    const T = text();
    const out = [];

    // 1. Weigh-in day (07:00–10:59)
    if (cfg.weighInDay !== null && dow === cfg.weighInDay && hour >= 7 && hour < 11) {
      const weighed = store.puls.live('measurement', "kind = 'weight' AND date = ?", today);
      if (!weighed.length) {
        out.push({ key: `weighin:${today}`, day: today, message: { title: T.weighInTitle, body: T.weighInBody, url: '/body', tag: 'weighin' } });
      }
    }

    // 2. No training for N days (16:00–19:59)
    if (cfg.noTrainingDays !== null && hour >= 16 && hour < 20) {
      const sessions = store.puls.live('session', "date != '' AND date <= ?", today);
      if (sessions.length) {
        const latest = sessions.reduce((max, s) => (s.date > max ? s.date : max), '');
        const gap = daysBetween(latest, today);
        if (gap >= cfg.noTrainingDays) {
          out.push({ key: `notraining:${today}`, day: today, message: { title: T.noTrainingTitle(gap), body: T.noTrainingBody, url: '/training', tag: 'notraining' } });
        }
      }
    }

    // 3. Dinner not logged yet (within 2 hours of dinnerHour)
    if (cfg.dinnerHour !== null && hour >= cfg.dinnerHour && hour < cfg.dinnerHour + 2) {
      const recent = store.puls.live('meal', 'date >= ? AND date <= ?', addDays(today, -1), today);
      const hasDinner = recent.some((m) => m.date === today && m.slot === 'dinner');
      if (recent.length && !hasDinner) {
        out.push({ key: `dinner:${today}`, day: today, message: { title: T.dinnerTitle, body: T.dinnerBody, url: '/food', tag: 'dinner' } });
      }
    }

    // 4. Open habits in the evening (within 2 hours of habitsHour)
    if (cfg.habitsHour !== null && hour >= cfg.habitsHour && hour < cfg.habitsHour + 2) {
      const habits = store.puls.live('habit', '1').sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
      if (habits.length) {
        const done = doneDates(store.puls.live('tick', 'date = ?', today));
        const open = habits.filter((h) => !done.get(h.id)?.has(today));
        if (open.length) {
          const names = open.slice(0, 4).map((h) => h.name).join(', ') + (open.length > 4 ? ' …' : '');
          out.push({ key: `habits:${today}`, day: today, message: { title: T.habitsTitle(open.length), body: names, url: '/', tag: 'habits' } });
        }
      }
    }

    return out.filter((n) => !store.push.wasSent(n.key)).slice(0, room);
  }

  async function check(now = new Date()) {
    const items = due(now);
    for (const { key, day } of items) store.push.markSent(key, day);
    await Promise.allSettled(items.map(({ message }) => send(message)));
    store.push.pruneSent(new Date(Date.now() - 90 * 86_400_000).toISOString());
  }

  function start() {
    const run = () => check().catch((err) => console.error('Nudges:', err));
    setTimeout(run, 30_000).unref();
    setInterval(run, CHECK_EVERY_MS).unref();
  }

  return { setup, setOrigin, subject, start, send, due, check, publicKey: () => publicKey, testText: (lang) => text(lang).test };
}
