// The morning summary: once a day at the time you chose (prefs.morning), a push to your devices
// with what's on: the appointments (Termine), the tasks (To-do), birthdays and plans (People),
// the family's birthdays and anniversaries (Stammbaum).
// Put together from the same answers as Heute (today.js), for the mode of the day: work on the
// days of your work hours (prefs.schedule), private otherwise. Nothing goes out without a device
// signed up, and on a day with nothing on, nothing goes out at all.
//
// Push as in To-do (its server/reminders.js): VAPID keys made on the first start and kept in the
// settings table; only the browsers' own push services are accepted as endpoints.

import webpush from 'web-push';
import { sameBirthday } from '../web/src/lib/birthdays.js';

const CHECK_EVERY_MS = 60_000;
const WINDOW_H = 3; // from the time on, for a few hours (a late start still sends it)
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
  de: {
    hello: 'Guten Morgen',
    meetings: (n, first) => (n === 1 ? `1 Termin: ${first}` : `${n} Termine, der erste ${first}`),
    allDay: 'ganztägig',
    tasks: (n, overdue) => `${n === 1 ? '1 Aufgabe' : `${n} Aufgaben`} fällig${overdue ? `, ${overdue} überfällig` : ''}`,
    birthday: (name, age) => `Geburtstag: ${name}${age ? ` (wird ${age})` : ''}`,
    anniversary: (names, years, kind) => `${kind === 'married' ? 'Hochzeitstag' : 'Jahrestag'}: ${names} (${years} ${years === 1 ? 'Jahr' : 'Jahre'})`,
    plan: (title, time) => `Heute: ${title}${time ? ` um ${time}` : ''}`,
    quiet: 'Heute steht nichts an.',
  },
  en: {
    hello: 'Good morning',
    meetings: (n, first) => (n === 1 ? `1 appointment: ${first}` : `${n} appointments, the first ${first}`),
    allDay: 'all day',
    tasks: (n, overdue) => `${n === 1 ? '1 task' : `${n} tasks`} due${overdue ? `, ${overdue} overdue` : ''}`,
    birthday: (name, age) => `Birthday: ${name}${age ? ` (turns ${age})` : ''}`,
    anniversary: (names, years, kind) => `${kind === 'married' ? 'Wedding anniversary' : 'Anniversary'}: ${names} (${years} ${years === 1 ? 'year' : 'years'})`,
    plan: (title, time) => `Today: ${title}${time ? ` at ${time}` : ''}`,
    quiet: 'Nothing on today.',
  },
};

const pad = (n) => String(n).padStart(2, '0');
export const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const weekday = (d) => ((d.getDay() + 6) % 7) + 1;

// sections: Heute's answers ([{ app, data }]) → { title, body, lines } or null when nothing is on
export function morningMessage(sections, { today, lang = 'de', dateText = today }) {
  const T = TEXT[lang] || TEXT.de;
  const data = (app) => sections.find((s) => s.app === app)?.data;
  const lines = [];

  const meetings = (data('termine')?.events || []).filter((e) => String(e.start).slice(0, 10) <= today && String(e.end).slice(0, 10) >= today);
  if (meetings.length) {
    const timed = meetings.filter((e) => !e.all_day);
    const first = timed[0] || meetings[0];
    const when = first.all_day ? T.allDay : String(first.start).slice(11, 16);
    lines.push(T.meetings(meetings.length, `${when} ${first.title}`.trim()));
  }

  const todo = data('todo');
  const due = (Number(todo?.today) || 0) + (Number(todo?.overdue) || 0);
  if (due) lines.push(T.tasks(due, Number(todo.overdue) || 0));

  // Birthdays from Stammbaum (family) and People (contacts), someone in both once (birthdays.js)
  const people = data('people');
  const named = [];
  for (const b of [...(data('stammbaum')?.birthdays || []), ...(people?.birthdays || [])].filter((b) => b.date === today)) {
    if (named.some((n) => sameBirthday(n, b))) continue;
    named.push(b);
    lines.push(T.birthday(b.name, b.age));
  }
  for (const a of (data('stammbaum')?.anniversaries || []).filter((a) => a.date === today)) lines.push(T.anniversary(a.names, a.years, a.kind));
  for (const e of (people?.events || []).filter((e) => e.date === today)) lines.push(T.plan(e.title, e.time ? String(e.time).slice(0, 5) : ''));

  if (!lines.length) return null;
  return { title: `${T.hello} · ${dateText}`, body: lines.join('\n'), lines };
}

// The mode of the morning: work on the days of your work hours (when they're on), else private
export const modeOfDay = (prefs, date) => (prefs.schedule?.on && prefs.schedule.days.includes(weekday(date)) ? 'work' : 'private');

// Is it time? prefs.morning: { on, time: 'HH:MM', days: [1..7] }
export function isMorning(morning, date) {
  if (!morning?.on || !morning.days.includes(weekday(date))) return false;
  const now = hhmm(date);
  const [h, m] = morning.time.split(':').map(Number);
  const end = `${pad(Math.min(23, h + WINDOW_H))}:${pad(m)}`;
  return now >= morning.time && now < end;
}

// store: { users, push } (db.js); prefs: createPrefs(); ask(mode, area) → Heute's sections
export function createMorning({ store, prefs, ask, sendPush = (...a) => webpush.sendNotification(...a), log = console } = {}) {
  let keys = null;
  const lang = () => store.ownerLang() || 'de';
  const subject = () => process.env.VAPID_SUBJECT || store.users.getSetting('push_origin') || 'mailto:start@localhost';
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

  // Where a device reached Start (https only): the push services' contact, unless VAPID_SUBJECT says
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
        await sendPush({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(message), { TTL: 4 * 3600, timeout: SEND_TIMEOUT_MS });
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) store.push.remove(sub.endpoint);
        else log.warn(`Push failed: ${err.message}`);
        throw err;
      }
    }));
    return results.some((r) => r.status === 'fulfilled');
  }

  // The summary for now (also the test from the settings: then `quiet` instead of nothing)
  async function compose(now = new Date(), { quiet = false } = {}) {
    const p = prefs.load();
    const mode = modeOfDay(p, now);
    const sections = await ask(mode, p.areas[mode]);
    const today = localDay(now);
    const dateText = new Intl.DateTimeFormat(lang(), { weekday: 'long', day: 'numeric', month: 'long' }).format(now);
    const msg = morningMessage(sections, { today, lang: lang(), dateText });
    if (msg || !quiet) return msg && { title: msg.title, body: msg.body, url: '/', tag: 'morning' };
    return { title: `${(TEXT[lang()] || TEXT.de).hello} · ${dateText}`, body: (TEXT[lang()] || TEXT.de).quiet, url: '/', tag: 'morning' };
  }

  let checking = false;
  async function check(now = new Date()) {
    if (checking) return false;
    if (!store.push.count() || !isMorning(prefs.load().morning, now)) return false;
    const key = `morning:${localDay(now)}`;
    if (store.push.wasSent(key)) return false;
    checking = true;
    try {
      const message = await compose(now);
      if (!message) return false;
      const delivered = await send(message);
      if (delivered) store.push.markSent(key);
      return delivered;
    } finally {
      checking = false;
    }
  }

  function start() {
    const run = () => check().catch((err) => log.error('Morning:', err));
    setTimeout(run, 15_000).unref?.();
    setInterval(run, CHECK_EVERY_MS).unref?.();
  }

  return { setup, setOrigin, start, send, compose, check, publicKey: () => keys?.publicKey ?? null };
}
