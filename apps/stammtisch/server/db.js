import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { broken, checkBackup, cleanRow, columnsOf, insertRow, listOf, restoring } from './kit/backup.js';
import { createUserStore } from './kit/users.js';
import { addDays, daysBetween, upcomingBirthdays } from './friends.js';
import { search } from './search.js';

export const DATA_DIR = process.env.DATA_DIR || './data';
export const PHOTO_DIR = join(DATA_DIR, 'photos');
mkdirSync(PHOTO_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'stammtisch.db'));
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
if (!hasColumn('facts', 'category')) db.exec("ALTER TABLE facts ADD COLUMN category TEXT NOT NULL DEFAULT 'other'");

export const KINDS = ['meet', 'call', 'trip', 'party', 'note'];
export const FACT_CATEGORIES = ['family', 'work', 'likes', 'food', 'other'];
export const STATUSES = ['idea', 'planned', 'done', 'cancelled'];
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

export const FRIEND_FIELDS = ['name', 'nickname', 'birthday', 'met_on', 'met_story', 'city', 'address', 'phone', 'email', 'contact_weeks', 'notes', 'archived'];

// One row per friend with what the lists need: circles, last time seen, last contact, next plan.
// Contact includes calls; "seen" only meeting in person.
function friendsQuery(where) {
  return `
    SELECT f.*,
      (SELECT json_group_array(c.name) FROM friend_circles fc JOIN circles c ON c.id = fc.circle_id WHERE fc.friend_id = f.id) AS circle_names,
      (SELECT MAX(e.date) FROM events e JOIN event_friends ef ON ef.event_id = e.id
        WHERE ef.friend_id = f.id AND e.status = 'done' AND e.kind IN ${SEEN_KINDS} AND e.date <= :today) AS last_seen,
      (SELECT MAX(e.date) FROM events e JOIN event_friends ef ON ef.event_id = e.id
        WHERE ef.friend_id = f.id AND e.status = 'done' AND e.kind IN ${CONTACT_KINDS} AND e.date <= :today) AS last_contact,
      (SELECT MIN(e.date) FROM events e JOIN event_friends ef ON ef.event_id = e.id
        WHERE ef.friend_id = f.id AND e.status = 'planned' AND e.date >= :today) AS next_plan,
      (SELECT COUNT(*) FROM events e JOIN event_friends ef ON ef.event_id = e.id
        WHERE ef.friend_id = f.id AND e.status = 'done' AND e.kind IN ${SEEN_KINDS} AND substr(e.date, 1, 4) = substr(:today, 1, 4)) AS seen_this_year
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

export function deleteFriend(id) {
  transaction(() => {
    // Events with only this friend go with them; shared events stay for the others
    db.prepare(`DELETE FROM events WHERE id IN (
      SELECT event_id FROM event_friends WHERE friend_id = ?
      EXCEPT SELECT event_id FROM event_friends WHERE friend_id <> ?)`).run(id, id);
    db.prepare('DELETE FROM friends WHERE id = ?').run(id);
    pruneCircles();
  });
}

// --- circles ---

export const listCircles = () =>
  db.prepare(`SELECT c.id, c.name, COUNT(fc.friend_id) AS friends FROM circles c
    LEFT JOIN friend_circles fc ON fc.circle_id = c.id GROUP BY c.id ORDER BY c.name COLLATE NOCASE`).all();

export const friendIdsInCircle = (circleId) =>
  db.prepare('SELECT friend_id FROM friend_circles WHERE circle_id = ?').all(circleId).map((r) => r.friend_id);

const pruneCircles = () => db.prepare('DELETE FROM circles WHERE id NOT IN (SELECT circle_id FROM friend_circles)').run();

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

export const getEvent = (id) => withFriends(db.prepare('SELECT * FROM events WHERE id = ?').all(id))[0];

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
  const where = [`(e.status = 'done' OR (e.status = 'planned' AND e.date < :today)
    OR (e.status = 'cancelled' AND (e.date IS NULL OR e.date <= :today)))`];
  const params = { today, limit, offset };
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
    where.push("(e.title LIKE :q ESCAPE '\\' OR e.place LIKE :q ESCAPE '\\' OR e.notes LIKE :q ESCAPE '\\')");
    params.q = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  }
  return withFriends(db.prepare(`SELECT e.* FROM events e WHERE ${where.join(' AND ')}
    ORDER BY e.date DESC, e.time DESC, e.id DESC LIMIT :limit OFFSET :offset`).all(params));
}

// Plans from today on, soonest first
export const upcoming = (today = localDate(), limit = 50) =>
  withFriends(db.prepare("SELECT * FROM events WHERE status = 'planned' AND date >= ? ORDER BY date, time IS NOT NULL, time, id LIMIT ?").all(today, limit));

// Plans whose day has passed: did they happen?
export const pastPlans = (today = localDate()) =>
  withFriends(db.prepare("SELECT * FROM events WHERE status = 'planned' AND date < ? ORDER BY date DESC LIMIT 20").all(today));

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

// For Start's overview (server/link.js, /api/link/today): plans and birthdays from today through
// `days` days out, 8 of each. Only what the overview shows: who comes by first name (as the app
// shows them), whose birthday it is and the age they turn; no places, notes or birth dates.
const firstName = (f) => f.nickname || f.name.split(' ')[0];
export function linkToday(today = localDate(), days = 14) {
  const until = addDays(today, days);
  const events = withFriends(db.prepare("SELECT id, title, date, time FROM events WHERE status = 'planned' AND date >= ? AND date <= ? ORDER BY date, time IS NOT NULL, time, id LIMIT 8").all(today, until))
    .map((e) => ({ id: e.id, title: e.title, date: e.date, time: e.time, people: e.friends.map(firstName), path: `/event/${e.id}` }));
  const friends = db.prepare('SELECT id, name, birthday, archived FROM friends WHERE birthday IS NOT NULL ORDER BY name COLLATE NOCASE').all();
  const birthdays = upcomingBirthdays(friends, today, days).slice(0, 8)
    .map((b) => ({ id: b.friend.id, name: b.friend.name, date: b.date, age: b.age, path: `/friend/${b.friend.id}` }));
  return { events, birthdays };
}

// For Termine (server/link.js, /api/link/calendar): plans and birthdays between `from` and `to`,
// with the same few fields as linkToday (no places, notes or birth dates)
export function linkCalendar(from, to) {
  const events = withFriends(db.prepare("SELECT id, title, date, time FROM events WHERE status = 'planned' AND date >= ? AND date <= ? ORDER BY date, time IS NOT NULL, time, id LIMIT 300").all(from, to))
    .map((e) => ({ id: `e${e.id}`, title: e.title, date: e.date, time: e.time || null, detail: e.friends.map(firstName).join(', '), kind: 'plan', path: `/event/${e.id}` }));
  const friends = db.prepare('SELECT id, name, birthday, archived FROM friends WHERE birthday IS NOT NULL').all();
  const birthdays = upcomingBirthdays(friends, from, daysBetween(from, to))
    .map((b) => ({ id: `b${b.friend.id}`, title: b.friend.name, date: b.date, time: null, detail: '', age: b.age, kind: 'birthday', path: `/friend/${b.friend.id}` }));
  return { events: [...events, ...birthdays] };
}

// For Start's search (server/link.js, /api/link/search): friends by name, nickname or city (the
// archived ones last) and events of any status by title, the latest first. Only what the hit
// shows: the name and city, the title and day; no phone numbers, e-mail, addresses, birthdays or notes.
export function linkSearch(q) {
  const friends = db.prepare('SELECT id, name, nickname, city, archived FROM friends ORDER BY name COLLATE NOCASE, id').all()
    .map((f) => ({ kind: 'friend', ...f }));
  const events = db.prepare('SELECT id, title, date, time FROM events ORDER BY date IS NULL, date DESC, time DESC, id DESC').all()
    .map((e) => ({ kind: 'plan', ...e }));
  return search(q, [...friends, ...events], {
    titles: (x) => (x.kind === 'friend' ? [x.name, x.nickname || ''] : x.title),
    other: (x) => (x.kind === 'friend' ? [x.city || ''] : []),
    later: (x) => x.kind === 'friend' && Boolean(x.archived),
    hit: (x) => (x.kind === 'friend'
      ? { id: `f${x.id}`, title: x.name, detail: x.city || '', path: `/friend/${x.id}`, kind: 'friend' }
      : { id: `e${x.id}`, title: x.title, detail: [x.date, x.time].filter(Boolean).join(' '), path: `/event/${x.id}`, kind: 'plan' }),
  });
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

export function exportAll() {
  const all = (sql) => db.prepare(sql).all();
  return {
    friends: all('SELECT * FROM friends ORDER BY id'),
    circles: all('SELECT * FROM circles ORDER BY id'),
    friend_circles: all('SELECT * FROM friend_circles'),
    facts: all('SELECT * FROM facts ORDER BY id'),
    events: all('SELECT * FROM events ORDER BY id'),
    event_friends: all('SELECT * FROM event_friends'),
    gifts: all('SELECT * FROM gifts ORDER BY id'),
  };
}

// POST /api/restore: a file from exportAll put back. It replaces everything exportAll holds
// (friends, circles, facts, events, gifts, who is in which); the ids stay as in the file, so
// To-do's tasks and Fernweh's people still find their friend. Photos are files, not in the
// backup: a friend whose photo isn't in the photos folder comes back without one.
// → { counts, removedPhotos } (the photos no friend has any more, for the server to delete)
const RESTORE_TABLES = ['friends', 'circles', 'events', 'facts', 'gifts', 'friend_circles', 'event_friends'];
export function restoreAll(data) {
  checkBackup(data, 'stammtisch');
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
  for (const friend of rows.friends) {
    const file = friend.photo_file;
    if (file && (file !== basename(file) || !existsSync(join(PHOTO_DIR, file)))) friend.photo_file = null;
  }
  const before = db.prepare('SELECT photo_file FROM friends WHERE photo_file IS NOT NULL').all().map((r) => r.photo_file);
  restoring(db, () => {
    for (const table of [...RESTORE_TABLES].reverse()) db.prepare(`DELETE FROM ${table}`).run();
    for (const table of RESTORE_TABLES) for (const row of rows[table]) insertRow(db, table, row);
  });
  const kept = new Set(rows.friends.map((f) => f.photo_file).filter(Boolean));
  return {
    counts: Object.fromEntries(RESTORE_TABLES.map((table) => [table, rows[table].length])),
    removedPhotos: before.filter((file) => !kept.has(file)),
  };
}
