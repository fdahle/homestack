import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { broken, checkBackup, cleanRow, columnsOf, insertRow, listOf, restoring } from './kit/backup.js';
import { createUserStore } from './kit/users.js';
import { addDays, daysBetween, nextBirthday, upcomingBirthdays } from './friends.js';
import { imageType, isPhotoName } from './photos.js';
import { fold, search } from './search.js';

export const DATA_DIR = process.env.DATA_DIR || './data';
export const PHOTO_DIR = join(DATA_DIR, 'photos');
mkdirSync(PHOTO_DIR, { recursive: true });

// Carry over the database file from before the renames (Stammtisch, then People) on the first start
const DB_PATH = join(DATA_DIR, 'contacts.db');
const LEGACY_DB = ['people.db', 'stammtisch.db'].map((name) => join(DATA_DIR, name)).find((path) => existsSync(path));
if (!existsSync(DB_PATH) && LEGACY_DB) {
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(`${LEGACY_DB}${suffix}`)) renameSync(`${LEGACY_DB}${suffix}`, `${DB_PATH}${suffix}`);
  }
}

export const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  -- birthday: 'YYYY-MM-DD', or '--MM-DD' when the year is unknown.
  -- met_on: 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD', as precise as you remember it.
  -- contact_weeks: remind me when we haven't been in touch for this long (NULL = never).
  CREATE TABLE IF NOT EXISTS friends (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    nickname TEXT,
    photo_file TEXT,
    birthday TEXT,
    met_on TEXT,
    met_story TEXT,
    city TEXT,
    address TEXT,
    phone TEXT,
    email TEXT,
    contact_weeks INTEGER,
    notes TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  -- Groups of friends: "Uni", "Klettern", "Arbeit"
  CREATE TABLE IF NOT EXISTS circles (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE
  );

  CREATE TABLE IF NOT EXISTS friend_circles (
    friend_id INTEGER NOT NULL REFERENCES friends(id) ON DELETE CASCADE,
    circle_id INTEGER NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
    PRIMARY KEY (friend_id, circle_id)
  );
  CREATE INDEX IF NOT EXISTS friend_circles_circle ON friend_circles (circle_id);

  -- Free-form things worth remembering: "Partnerin: Anna", "vegetarisch", "Schuhgröße 44".
  -- category: family, work, likes, food or other, to show them in groups.
  CREATE TABLE IF NOT EXISTS facts (
    id INTEGER PRIMARY KEY,
    friend_id INTEGER NOT NULL REFERENCES friends(id) ON DELETE CASCADE,
    label TEXT NOT NULL DEFAULT '',
    value TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'other',
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS facts_friend ON facts (friend_id, position);

  -- Everything that happens with friends. status: idea (no date yet), planned, done, cancelled.
  -- kind: meet, call, trip, party, or note (something from their life, not a meeting).
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'meet',
    status TEXT NOT NULL DEFAULT 'done',
    date TEXT,
    time TEXT,
    end_date TEXT,
    place TEXT,
    notes TEXT,
    source TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS events_date ON events (date);

  CREATE TABLE IF NOT EXISTS event_friends (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    friend_id INTEGER NOT NULL REFERENCES friends(id) ON DELETE CASCADE,
    PRIMARY KEY (event_id, friend_id)
  );
  CREATE INDEX IF NOT EXISTS event_friends_friend ON event_friends (friend_id);

  -- given_on NULL = still an idea
  CREATE TABLE IF NOT EXISTS gifts (
    id INTEGER PRIMARY KEY,
    friend_id INTEGER NOT NULL REFERENCES friends(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    occasion TEXT,
    given_on TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS gifts_friend ON gifts (friend_id);

  -- Photos of an event (files in photos/, named e<event id>-…), oldest first
  CREATE TABLE IF NOT EXISTS event_photos (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    file TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS event_photos_event ON event_photos (event_id);

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  -- Reminders already sent, so each goes out once
  CREATE TABLE IF NOT EXISTS sent_reminders (
    key TEXT PRIMARY KEY,
    sent_at TEXT NOT NULL
  );
`);

// Columns added after the first version
const hasColumn = (table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
if (!hasColumn('friends', 'address')) db.exec('ALTER TABLE friends ADD COLUMN address TEXT');
if (!hasColumn('friends', 'company')) db.exec('ALTER TABLE friends ADD COLUMN company TEXT');
if (!hasColumn('friends', 'role')) db.exec('ALTER TABLE friends ADD COLUMN role TEXT');
if (!hasColumn('friends', 'relation')) db.exec("ALTER TABLE friends ADD COLUMN relation TEXT NOT NULL DEFAULT 'friend'");
if (!hasColumn('facts', 'category')) db.exec("ALTER TABLE facts ADD COLUMN category TEXT NOT NULL DEFAULT 'other'");

export const KINDS = ['meet', 'call', 'trip', 'party', 'note'];
export const FACT_CATEGORIES = ['family', 'work', 'likes', 'food', 'other'];
export const STATUSES = ['idea', 'planned', 'done', 'cancelled'];
export const RELATIONS = ['friend', 'colleague', 'family', 'other'];
// Kinds that count as being in touch, and as having seen each other
const CONTACT_KINDS = "('meet', 'call', 'trip', 'party')";
const SEEN_KINDS = "('meet', 'trip', 'party')";

export const now = () => new Date().toISOString();

// 'YYYY-MM-DD' in the server's time zone (TZ), not UTC
export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// --- accounts & settings ---

// The users and settings tables (the kit's, the same schema Stammtisch always had, so accounts,
// sessions and settings carry over)
export const users = createUserStore(db);

export const setSetting = (key, value) => users.setSetting(key, value);
export const newToken = () => randomBytes(24).toString('base64url');
export const icsToken = () => users.getSetting('ics_token', newToken);
export const jsonSetting = (key, fallback) => JSON.parse(users.getSetting(key, () => JSON.stringify(fallback)));
export const setJsonSetting = (key, value) => setSetting(key, JSON.stringify(value));

// The language for push messages and the calendar: the newest account's. There is only one,
// unless you moved to the Authelia login, which makes a new account for you.
export const ownerLang = () => db.prepare('SELECT lang FROM users ORDER BY id DESC LIMIT 1').get()?.lang || 'de';

// --- friends ---

export const FRIEND_FIELDS = ['name', 'nickname', 'company', 'role', 'relation', 'birthday', 'met_on', 'met_story', 'city', 'address', 'phone', 'email', 'contact_weeks', 'notes', 'archived'];

// One row per person with what the lists need: circles, last time seen, last contact, next plan,
// plus searchable fact/gift text so the list finds colleagues and friends by anything you noted.
function friendsQuery(where) {
  return `
    SELECT f.*,
      (SELECT json_group_array(c.name) FROM friend_circles fc JOIN circles c ON c.id = fc.circle_id WHERE fc.friend_id = f.id) AS circle_names,
      (SELECT MAX(e.date) FROM events e JOIN event_friends ef ON ef.event_id = e.id
        WHERE ef.friend_id = f.id AND e.status = 'done' AND e.kind IN ${SEEN_KINDS} AND e.date <= :today) AS last_seen,
      (SELECT MAX(e.date) FROM events e JOIN event_friends ef ON ef.event_id = e.id
        WHERE ef.friend_id = f.id AND e.status = 'done' AND e.kind IN ${CONTACT_KINDS} AND e.date <= :today) AS last_contact,
      (SELECT MIN(e.date) FROM events e JOIN event_friends ef ON ef.event_id = e.id
        WHERE ef.friend_id = f.id AND e.status = 'planned' AND COALESCE(e.end_date, e.date) >= :today) AS next_plan,
      (SELECT COUNT(*) FROM events e JOIN event_friends ef ON ef.event_id = e.id
        WHERE ef.friend_id = f.id AND e.status = 'done' AND e.kind IN ${SEEN_KINDS} AND substr(e.date, 1, 4) = substr(:today, 1, 4)) AS seen_this_year,
      (SELECT group_concat(fa.label || ' ' || fa.value, ' ') FROM facts fa WHERE fa.friend_id = f.id) AS fact_text,
      (SELECT group_concat(g.title, ' ') FROM gifts g WHERE g.friend_id = f.id) AS gift_text
    FROM friends f
    ${where}
  `;
}

function formatFriend(row) {
  if (!row) return row;
  const { circle_names, ...f } = row;
  f.archived = Boolean(f.archived);
  // A JSON array, so any character can be in a circle's name (a separator like '|' could not)
  f.circles = circle_names ? JSON.parse(circle_names).sort((a, b) => a.localeCompare(b)) : [];
  return f;
}

export const listFriends = (today = localDate()) =>
  db.prepare(friendsQuery('ORDER BY f.name COLLATE NOCASE')).all({ today }).map(formatFriend);

export const getFriend = (id, today = localDate()) =>
  formatFriend(db.prepare(friendsQuery('WHERE f.id = :id')).get({ id, today }));

// For Fernweh's map (server/link.js): who they are and where they live, nothing else
export const linkPeople = () =>
  db.prepare('SELECT id, name, nickname, city, address, archived, updated_at FROM friends ORDER BY id').all()
    .map((f) => ({ id: f.id, name: f.name, nickname: f.nickname, city: f.city, address: f.address, archived: Boolean(f.archived), updated_at: f.updated_at }));

export const friendExists = (id) => Boolean(db.prepare('SELECT 1 FROM friends WHERE id = ?').get(id));
export const existingFriendIds = (ids) =>
  ids.length ? db.prepare(`SELECT id FROM friends WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => r.id) : [];

export function createFriend(fields) {
  const t = now();
  const { lastInsertRowid } = db.prepare('INSERT INTO friends (name, created_at, updated_at) VALUES (?, ?, ?)').run(fields.name, t, t);
  updateFriend(Number(lastInsertRowid), fields);
  return Number(lastInsertRowid);
}

export function updateFriend(id, fields) {
  const keys = FRIEND_FIELDS.filter((k) => fields[k] !== undefined);
  if (!keys.length) return;
  db.prepare(`UPDATE friends SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
    .run(...keys.map((k) => fields[k]), now(), id);
}

export const setFriendPhoto = (id, file) => db.prepare('UPDATE friends SET photo_file = ?, updated_at = ? WHERE id = ?').run(file, now(), id);

// → the photo files of the events that went with them, for the server to delete
export function deleteFriend(id) {
  return transaction(() => {
    // Events with only this friend go with them; shared events stay for the others
    const only = `SELECT event_id FROM event_friends WHERE friend_id = ?
      EXCEPT SELECT event_id FROM event_friends WHERE friend_id <> ?`;
    const files = db.prepare(`SELECT file FROM event_photos WHERE event_id IN (${only})`).all(id, id).map((r) => r.file);
    db.prepare(`DELETE FROM events WHERE id IN (${only})`).run(id, id);
    db.prepare('DELETE FROM friends WHERE id = ?').run(id);
    pruneCircles();
    return files;
  });
}

// --- circles ---

export const listCircles = () =>
  db.prepare(`SELECT c.id, c.name, COUNT(fc.friend_id) AS friends FROM circles c
    LEFT JOIN friend_circles fc ON fc.circle_id = c.id GROUP BY c.id ORDER BY c.name COLLATE NOCASE`).all();

export const friendIdsInCircle = (circleId) =>
  db.prepare('SELECT friend_id FROM friend_circles WHERE circle_id = ?').all(circleId).map((r) => r.friend_id);

const pruneCircles = () => db.prepare('DELETE FROM circles WHERE id NOT IN (SELECT circle_id FROM friend_circles)').run();

export function renameCircle(id, name) {
  const existing = db.prepare('SELECT id FROM circles WHERE id = ?').get(id);
  if (!existing) return false;
  transaction(() => {
    const clash = db.prepare('SELECT id FROM circles WHERE name = ? COLLATE NOCASE AND id <> ?').get(name, id);
    if (clash) {
      db.prepare('INSERT OR IGNORE INTO friend_circles (friend_id, circle_id) SELECT friend_id, ? FROM friend_circles WHERE circle_id = ?').run(clash.id, id);
      db.prepare('DELETE FROM circles WHERE id = ?').run(id);
    } else {
      db.prepare('UPDATE circles SET name = ? WHERE id = ?').run(name, id);
    }
  });
  return true;
}

export function deleteCircle(id) {
  const res = db.prepare('DELETE FROM circles WHERE id = ?').run(id);
  return res.changes > 0;
}

export function setFriendCircles(friendId, names) {
  transaction(() => {
    db.prepare('DELETE FROM friend_circles WHERE friend_id = ?').run(friendId);
    for (const name of names) {
      db.prepare('INSERT INTO circles (name) VALUES (?) ON CONFLICT (name) DO NOTHING').run(name);
      const circle = db.prepare('SELECT id FROM circles WHERE name = ?').get(name);
      db.prepare('INSERT OR IGNORE INTO friend_circles (friend_id, circle_id) VALUES (?, ?)').run(friendId, circle.id);
    }
    pruneCircles();
  });
}

// --- facts ---

export const factsOf = (friendId) => db.prepare('SELECT * FROM facts WHERE friend_id = ? ORDER BY position, id').all(friendId);
export const getFact = (id) => db.prepare('SELECT * FROM facts WHERE id = ?').get(id);

export function addFact(friendId, { label, value, category }) {
  const position = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM facts WHERE friend_id = ?').get(friendId).p;
  db.prepare('INSERT INTO facts (friend_id, label, value, category, position) VALUES (?, ?, ?, ?, ?)').run(friendId, label, value, category, position);
}

export const updateFact = (id, { label, value, category }) =>
  db.prepare('UPDATE facts SET label = ?, value = ?, category = ? WHERE id = ?').run(label, value, category, id);
export const deleteFact = (id) => db.prepare('DELETE FROM facts WHERE id = ?').run(id);
// Labels used before, with the group they were last put in, offered when adding a fact
export const factLabels = () =>
  db.prepare(`SELECT label, (SELECT category FROM facts f2 WHERE f2.label = f.label COLLATE NOCASE ORDER BY id DESC LIMIT 1) AS category
    FROM facts f WHERE label <> '' GROUP BY label COLLATE NOCASE ORDER BY COUNT(*) DESC LIMIT 50`).all();

// --- gifts ---

export const giftsOf = (friendId) =>
  db.prepare('SELECT * FROM gifts WHERE friend_id = ? ORDER BY given_on IS NOT NULL, given_on DESC, id DESC').all(friendId);
export const getGift = (id) => db.prepare('SELECT * FROM gifts WHERE id = ?').get(id);

export const addGift = (friendId, { title, occasion, given_on }) =>
  db.prepare('INSERT INTO gifts (friend_id, title, occasion, given_on, created_at) VALUES (?, ?, ?, ?, ?)').run(friendId, title, occasion, given_on, now());

export const updateGift = (id, { title, occasion, given_on }) =>
  db.prepare('UPDATE gifts SET title = ?, occasion = ?, given_on = ? WHERE id = ?').run(title, occasion, given_on, id);

export const deleteGift = (id) => db.prepare('DELETE FROM gifts WHERE id = ?').run(id);
export const giftIdeaCount = (friendId) => db.prepare('SELECT COUNT(*) AS n FROM gifts WHERE friend_id = ? AND given_on IS NULL').get(friendId).n;

// Every gift idea not given yet, of people not archived, the soonest birthday first (those
// without one by name): [{ id, title, occasion, friend: { id, name, nickname, photo_file }, birthday: { date, days, age } | null }]
export function allGiftIdeas(today = localDate()) {
  const rows = db.prepare(`SELECT g.id, g.title, g.occasion, f.id AS friend_id, f.name, f.nickname, f.photo_file, f.birthday
    FROM gifts g JOIN friends f ON f.id = g.friend_id
    WHERE g.given_on IS NULL AND f.archived = 0 ORDER BY f.name COLLATE NOCASE, g.id`).all();
  return rows.map((r) => {
    const birthday = nextBirthday(r.birthday, today);
    return {
      id: r.id, title: r.title, occasion: r.occasion,
      friend: { id: r.friend_id, name: r.name, nickname: r.nickname, photo_file: r.photo_file },
      birthday: birthday ? { date: birthday.date, days: birthday.days, age: birthday.age } : null,
    };
  }).sort((a, b) => (a.birthday?.days ?? Infinity) - (b.birthday?.days ?? Infinity));
}

// --- events ---

export const EVENT_FIELDS = ['title', 'kind', 'status', 'date', 'time', 'end_date', 'place', 'notes', 'source'];

// Adds friends: [{ id, name, nickname, photo_file }] to each event
function withFriends(events) {
  if (!events.length) return events;
  const rows = db.prepare(`SELECT ef.event_id, f.id, f.name, f.nickname, f.photo_file FROM event_friends ef
    JOIN friends f ON f.id = ef.friend_id WHERE ef.event_id IN (${events.map(() => '?').join(',')}) ORDER BY f.name COLLATE NOCASE`)
    .all(...events.map((e) => e.id));
  const byEvent = new Map(events.map((e) => [e.id, (e.friends = [])]));
  for (const { event_id, ...friend } of rows) byEvent.get(event_id).push(friend);
  return events;
}

// One event with its friends and photos ([{ id, file }])
export function getEvent(id) {
  const event = withFriends(db.prepare('SELECT * FROM events WHERE id = ?').all(id))[0];
  if (event) event.photos = photosOf(event.id);
  return event;
}

// --- event photos ---

export const photosOf = (eventId) => db.prepare('SELECT id, file FROM event_photos WHERE event_id = ? ORDER BY id').all(eventId);
export const getEventPhoto = (id) => db.prepare('SELECT * FROM event_photos WHERE id = ?').get(id);
export const addEventPhoto = (eventId, file) =>
  db.prepare('INSERT INTO event_photos (event_id, file, created_at) VALUES (?, ?, ?)').run(eventId, file, now());
export const deleteEventPhoto = (id) => db.prepare('DELETE FROM event_photos WHERE id = ?').run(id);

export function createEvent(fields, friendIds) {
  return transaction(() => {
    const t = now();
    const { lastInsertRowid } = db.prepare('INSERT INTO events (title, created_at, updated_at) VALUES (?, ?, ?)').run(fields.title, t, t);
    const id = Number(lastInsertRowid);
    updateEvent(id, fields, friendIds);
    return id;
  });
}

export function updateEvent(id, fields, friendIds) {
  const keys = EVENT_FIELDS.filter((k) => fields[k] !== undefined);
  if (keys.length) {
    db.prepare(`UPDATE events SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...keys.map((k) => fields[k]), now(), id);
  }
  if (friendIds) {
    db.prepare('DELETE FROM event_friends WHERE event_id = ?').run(id);
    for (const friendId of friendIds) db.prepare('INSERT OR IGNORE INTO event_friends (event_id, friend_id) VALUES (?, ?)').run(id, friendId);
  }
}

export const deleteEvent = (id) => db.prepare('DELETE FROM events WHERE id = ?').run(id);

// The timeline: what happened (done, plans whose day has passed, and cancelled plans once their
// day has come; until then they'd sit above everything that really happened), newest first.
// Filters: friend, circle, kind, q (text in title, place or notes).
export function timeline({ friend, circle, kind, q, offset = 0, limit = 100, today = localDate() }) {
  const where = [`(e.status = 'done' OR (e.status = 'planned' AND COALESCE(e.end_date, e.date) < :today)
    OR (e.status = 'cancelled' AND (e.date IS NULL OR e.date <= :today)))`];
  const params = { today };
  if (friend) {
    where.push('e.id IN (SELECT event_id FROM event_friends WHERE friend_id = :friend)');
    params.friend = friend;
  }
  if (circle) {
    where.push('e.id IN (SELECT ef.event_id FROM event_friends ef JOIN friend_circles fc ON fc.friend_id = ef.friend_id WHERE fc.circle_id = :circle)');
    params.circle = circle;
  }
  if (kind) {
    where.push('e.kind = :kind');
    params.kind = kind;
  }
  if (q) {
    // Accent/umlaut-insensitive search (SQLite LIKE only folds ASCII)
    const words = fold(q).split(' ').filter(Boolean);
    const all = db.prepare(`SELECT e.* FROM events e WHERE ${where.join(' AND ')}
      ORDER BY e.date DESC, e.time DESC, e.id DESC`).all(params);
    const hits = all.filter((e) => {
      const hay = fold(`${e.title || ''} ${e.place || ''} ${e.notes || ''}`);
      return words.every((w) => hay.includes(w));
    });
    return withFriends(hits.slice(offset, offset + limit));
  }
  return withFriends(db.prepare(`SELECT e.* FROM events e WHERE ${where.join(' AND ')}
    ORDER BY e.date DESC, e.time DESC, e.id DESC LIMIT :limit OFFSET :offset`).all({ ...params, limit, offset }));
}

// Plans running today or still ahead, soonest first (multi-day trips stay upcoming until end_date passes)
export const upcoming = (today = localDate(), limit = 50) =>
  withFriends(db.prepare("SELECT * FROM events WHERE status = 'planned' AND COALESCE(end_date, date) >= ? ORDER BY date, time IS NOT NULL, time, id LIMIT ?").all(today, limit));

// Plans whose end day has passed: did they happen?
export const pastPlans = (today = localDate()) =>
  withFriends(db.prepare("SELECT * FROM events WHERE status = 'planned' AND COALESCE(end_date, date) < ? ORDER BY date DESC LIMIT 20").all(today));

export const ideas = () => withFriends(db.prepare("SELECT * FROM events WHERE status = 'idea' ORDER BY created_at DESC").all());

export const recentEvents = (today = localDate(), limit = 5) =>
  withFriends(db.prepare("SELECT * FROM events WHERE status = 'done' AND date <= ? ORDER BY date DESC, id DESC LIMIT ?").all(today, limit));

// Earlier years on this day
export const onThisDay = (today = localDate()) =>
  withFriends(db.prepare("SELECT * FROM events WHERE status = 'done' AND substr(date, 6, 5) = substr(?, 6, 5) AND date < ? ORDER BY date DESC").all(today, today.slice(0, 4)));

// Everything with one friend: plans, ideas and the past
export const eventsOfFriend = (friendId) =>
  withFriends(db.prepare(`SELECT e.* FROM events e JOIN event_friends ef ON ef.event_id = e.id
    WHERE ef.friend_id = ? ORDER BY e.date IS NULL, e.date DESC, e.time DESC, e.id DESC`).all(friendId));

// Work or private, for Start and Calendar (?mode=, server/link.js). work: only colleagues, and
// the events with at least one colleague; private: everyone else, and the events with at least
// one person who isn't a colleague (or nobody at all). A plan with a colleague and a friend is in
// both. Without a mode (or another value): everything.
export const MODES = ['work', 'private'];
const COLLEAGUE_IN = (alias, op) => `EXISTS (SELECT 1 FROM event_friends mf JOIN friends mp ON mp.id = mf.friend_id
  WHERE mf.event_id = ${alias}.id AND mp.relation ${op} 'colleague')`;
function eventMode(mode, alias = 'events') {
  if (mode === 'work') return ` AND ${COLLEAGUE_IN(alias, '=')}`;
  if (mode === 'private') return ` AND (NOT EXISTS (SELECT 1 FROM event_friends mf WHERE mf.event_id = ${alias}.id) OR ${COLLEAGUE_IN(alias, '<>')})`;
  return '';
}
const friendMode = (mode) => (mode === 'work' ? " AND relation = 'colleague'" : mode === 'private' ? " AND relation <> 'colleague'" : '');

// For Start's overview (server/link.js, /api/link/today): plans and birthdays from today through
// `days` days out, 8 of each, and up to 5 plans of the last 30 days still waiting for "did it
// happen?" (open). Only what the overview shows: who comes by first name (as the app shows
// them), whose birthday it is and the age they turn; no places, notes or birth dates.
const firstName = (f) => f.nickname || f.name.split(' ')[0];
const linkPlan = (e) => ({ id: e.id, title: e.title, date: e.date, ...(e.end_date ? { end_date: e.end_date } : {}), time: e.time, people: e.friends.map(firstName), path: `/event/${e.id}` });
export function linkToday(today = localDate(), days = 14, { mode = '' } = {}) {
  const until = addDays(today, days);
  const events = withFriends(db.prepare(`SELECT id, title, date, end_date, time FROM events WHERE status = 'planned' AND COALESCE(end_date, date) >= ? AND date <= ?${eventMode(mode)}
    ORDER BY date, time IS NOT NULL, time, id LIMIT 8`).all(today, until)).map(linkPlan);
  const open = withFriends(db.prepare(`SELECT id, title, date, end_date, time FROM events WHERE status = 'planned' AND COALESCE(end_date, date) < ? AND COALESCE(end_date, date) >= ?${eventMode(mode)}
    ORDER BY date DESC, id DESC LIMIT 5`).all(today, addDays(today, -30))).map(linkPlan);
  const friends = db.prepare(`SELECT id, name, birthday, archived FROM friends WHERE birthday IS NOT NULL${friendMode(mode)} ORDER BY name COLLATE NOCASE`).all();
  const birthdays = upcomingBirthdays(friends, today, days).slice(0, 8)
    .map((b) => ({ id: b.friend.id, name: b.friend.name, date: b.date, age: b.age, path: `/friend/${b.friend.id}` }));
  return { events, birthdays, open };
}

// For Start's buttons on an open plan (server/link.js, POST /api/link/settle): it happened
// ('done') or not ('cancelled'). Only a plan whose (last) day has passed; → the plan, or null.
export function settlePlan(id, status, today = localDate()) {
  const plan = db.prepare("SELECT id, title FROM events WHERE id = ? AND status = 'planned' AND COALESCE(end_date, date) < ?").get(id, today);
  if (!plan) return null;
  db.prepare('UPDATE events SET status = ?, updated_at = ? WHERE id = ?').run(status, now(), id);
  return { id: plan.id, title: plan.title, status };
}

// For Calendar (server/link.js, /api/link/calendar): plans and birthdays between `from` and `to`,
// with the same few fields as linkToday (no places, notes or birth dates)
export function linkCalendar(from, to, { mode = '' } = {}) {
  const events = withFriends(db.prepare(`SELECT id, title, date, end_date, time FROM events WHERE status = 'planned' AND COALESCE(end_date, date) >= ? AND date <= ?${eventMode(mode)}
    ORDER BY date, time IS NOT NULL, time, id LIMIT 300`).all(from, to))
    .map((e) => ({ id: `e${e.id}`, title: e.title, date: e.date, ...(e.end_date ? { end_date: e.end_date } : {}), time: e.time || null, detail: e.friends.map(firstName).join(', '), kind: 'plan', path: `/event/${e.id}` }));
  const friends = db.prepare(`SELECT id, name, birthday, archived FROM friends WHERE birthday IS NOT NULL${friendMode(mode)}`).all();
  const birthdays = upcomingBirthdays(friends, from, daysBetween(from, to))
    .map((b) => ({ id: `b${b.friend.id}`, title: b.friend.name, date: b.date, time: null, detail: '', age: b.age, kind: 'birthday', path: `/friend/${b.friend.id}` }));
  return { events: [...events, ...birthdays] };
}

// For Start's search (server/link.js, /api/link/search): contacts by name, nickname, company, role
// or city (archived last; detail: role and company, else the city) and events of any status by
// title, latest first. No phone numbers, e-mail, addresses, birthdays, facts or notes.
export function linkSearch(q, { mode = '' } = {}) {
  const friends = db.prepare(`SELECT id, name, nickname, company, role, city, archived FROM friends WHERE 1${friendMode(mode)} ORDER BY name COLLATE NOCASE, id`).all()
    .map((f) => ({ kind: 'friend', ...f }));
  const events = db.prepare(`SELECT id, title, date, time FROM events WHERE 1${eventMode(mode)} ORDER BY date IS NULL, date DESC, time DESC, id DESC`).all()
    .map((e) => ({ kind: 'plan', ...e }));
  return search(q, [...friends, ...events], {
    titles: (x) => (x.kind === 'friend' ? [x.name, x.nickname || ''] : x.title),
    other: (x) => (x.kind === 'friend' ? [x.company || '', x.role || '', x.city || ''] : []),
    later: (x) => x.kind === 'friend' && Boolean(x.archived),
    hit: (x) => (x.kind === 'friend'
      ? { id: `f${x.id}`, title: x.name, detail: [x.role, x.company].filter(Boolean).join(' · ') || x.city || '', path: `/friend/${x.id}`, kind: 'friend' }
      : { id: `e${x.id}`, title: x.title, detail: [x.date, x.time].filter(Boolean).join(' '), path: `/event/${x.id}`, kind: 'plan' }),
  });
}

// The year in review (GET /api/review/:year): what happened that year, counted from the events
// that happened (done) up to today. → { year, years (with something, newest first), total,
// kinds: { meet, call, trip, party }, months: [12 counts], people (how many different ones),
// top: [{ friend, n }] (the 10 seen or spoken to most), newPeople: [friend] (met that year),
// trips: [{ id, title, date, end_date }], places: [[place, n]] (the 5 most frequent) }
export function yearReview(year, today = localDate()) {
  const y = String(year);
  const years = db.prepare(`SELECT DISTINCT substr(date, 1, 4) AS y FROM events WHERE status = 'done' AND date <= ? ORDER BY y DESC`).all(today).map((r) => r.y);
  const events = withFriends(db.prepare(`SELECT id, title, kind, date, end_date, place FROM events
    WHERE status = 'done' AND kind IN ${CONTACT_KINDS} AND substr(date, 1, 4) = ? AND date <= ? ORDER BY date, id`).all(y, today));
  const kinds = { meet: 0, call: 0, trip: 0, party: 0 };
  const months = Array(12).fill(0);
  const byFriend = new Map();
  const places = new Map();
  for (const e of events) {
    kinds[e.kind]++;
    months[Number(e.date.slice(5, 7)) - 1]++;
    for (const f of e.friends) {
      const entry = byFriend.get(f.id) || { friend: f, n: 0 };
      entry.n++;
      byFriend.set(f.id, entry);
    }
    const place = e.place?.trim();
    if (place) places.set(place, (places.get(place) || 0) + 1);
  }
  const top = [...byFriend.values()].sort((a, b) => b.n - a.n || a.friend.name.localeCompare(b.friend.name)).slice(0, 10);
  const newPeople = db.prepare('SELECT id, name, nickname, photo_file, met_on FROM friends WHERE substr(met_on, 1, 4) = ? ORDER BY met_on, name COLLATE NOCASE').all(y);
  return {
    year: Number(y),
    years: years.map(Number),
    total: events.length,
    kinds,
    months,
    people: byFriend.size,
    top,
    newPeople,
    trips: events.filter((e) => e.kind === 'trip').map(({ id, title, date, end_date }) => ({ id, title, date, end_date })),
    places: [...places].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5),
  };
}

// Plans on a day, for the reminder the day before
export const plansOn = (date) => withFriends(db.prepare("SELECT * FROM events WHERE status = 'planned' AND date = ? ORDER BY time, id").all(date));

// --- push & reminders ---

export const listPushSubscriptions = () => db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions').all();
export const countPushSubscriptions = () => db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n;

export const savePushSubscription = ({ endpoint, p256dh, auth }) =>
  db.prepare(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`).run(endpoint, p256dh, auth, now());

export const deletePushSubscription = (endpoint) => db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);

export const wasSent = (key) => Boolean(db.prepare('SELECT 1 FROM sent_reminders WHERE key = ?').get(key));
export const markSent = (key) => db.prepare('INSERT OR IGNORE INTO sent_reminders (key, sent_at) VALUES (?, ?)').run(key, now());
export const pruneSent = (beforeIso) => db.prepare('DELETE FROM sent_reminders WHERE sent_at < ?').run(beforeIso);

// --- export ---

// withPhotos: the photo files too, as { photos: { "<file>": "<base64>" } }, so the backup holds
// everything (GET /api/export.json?photos=1); without them it is small enough to keep often.
export function exportAll({ withPhotos = false } = {}) {
  const all = (sql) => db.prepare(sql).all();
  const out = {
    friends: all('SELECT * FROM friends ORDER BY id'),
    circles: all('SELECT * FROM circles ORDER BY id'),
    friend_circles: all('SELECT * FROM friend_circles'),
    facts: all('SELECT * FROM facts ORDER BY id'),
    events: all('SELECT * FROM events ORDER BY id'),
    event_friends: all('SELECT * FROM event_friends'),
    event_photos: all('SELECT * FROM event_photos ORDER BY id'),
    gifts: all('SELECT * FROM gifts ORDER BY id'),
  };
  if (withPhotos) {
    out.photos = {};
    for (const file of [...out.friends.map((f) => f.photo_file), ...out.event_photos.map((p) => p.file)]) {
      const path = join(PHOTO_DIR, basename(file || ''));
      if (file && isPhotoName(file) && existsSync(path)) out.photos[file] = readFileSync(path).toString('base64');
      else if (file) console.warn(`Export: photo ${file} left out (not there, or not a name the app gives)`);
    }
  }
  return out;
}

// The photo files of a backup made with them: written into the photos folder (only names the
// app gives, only real images; one already there is left as it is)
function restorePhotos(photos) {
  if (photos === undefined) return;
  if (!photos || typeof photos !== 'object' || Array.isArray(photos)) throw broken('photos');
  const files = Object.entries(photos).map(([name, data]) => {
    const buffer = typeof data === 'string' ? Buffer.from(data, 'base64') : null;
    if (!isPhotoName(name) || !imageType(buffer)) throw broken(`photos: ${String(name).slice(0, 60)}`);
    return [name, buffer];
  });
  for (const [name, buffer] of files) {
    const path = join(PHOTO_DIR, name);
    if (!existsSync(path)) writeFileSync(path, buffer);
  }
}

// POST /api/restore: a file from exportAll put back. It replaces everything exportAll holds
// (friends, circles, facts, events, their photos, gifts, who is in which); the ids stay as in
// the file, so To-do's tasks and Fernweh's people still find their friend. A backup made with
// photos brings them along; otherwise a photo that isn't in the photos folder is left out.
// Backups from when the app was Stammtisch or People (app: 'stammtisch', 'people') are taken too.
// → { counts, removedPhotos } (the photos nobody and no event has any more, for the server to delete)
const RESTORE_TABLES = ['friends', 'circles', 'events', 'facts', 'gifts', 'friend_circles', 'event_friends', 'event_photos'];
export function restoreAll(data) {
  checkBackup(['stammtisch', 'people'].includes(data?.app) ? { ...data, app: 'contacts' } : data, 'contacts');
  const rows = Object.fromEntries(RESTORE_TABLES.map((table) => {
    const columns = columnsOf(db, table);
    return [table, listOf(data, table).map((row, i) => cleanRow(columns, table, row, i))];
  }));
  const check = (table, column, allowed) => rows[table].forEach((row, i) => {
    if (column in row && !allowed.includes(row[column])) throw broken(`${table} ${i + 1}: ${column}`);
  });
  check('events', 'kind', KINDS);
  check('events', 'status', STATUSES);
  check('facts', 'category', FACT_CATEGORIES);
  check('friends', 'relation', RELATIONS);
  restorePhotos(data.photos);
  // A file in the photos folder itself (no other folder), there now
  const usable = (file) => file && file === basename(file) && existsSync(join(PHOTO_DIR, file));
  for (const friend of rows.friends) {
    if (friend.photo_file && !usable(friend.photo_file)) friend.photo_file = null;
  }
  rows.event_photos = rows.event_photos.filter((p) => usable(p.file));
  const before = [
    ...db.prepare('SELECT photo_file AS file FROM friends WHERE photo_file IS NOT NULL').all(),
    ...db.prepare('SELECT file FROM event_photos').all(),
  ].map((r) => r.file);
  restoring(db, () => {
    for (const table of [...RESTORE_TABLES].reverse()) db.prepare(`DELETE FROM ${table}`).run();
    for (const table of RESTORE_TABLES) for (const row of rows[table]) insertRow(db, table, row);
  });
  const kept = new Set([...rows.friends.map((f) => f.photo_file), ...rows.event_photos.map((p) => p.file)].filter(Boolean));
  return {
    counts: Object.fromEntries(RESTORE_TABLES.map((table) => [table, rows[table].length])),
    removedPhotos: before.filter((file) => !kept.has(file)),
  };
}
