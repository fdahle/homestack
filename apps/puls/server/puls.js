// Everything Puls keeps: meals and your foods, sports and training sessions, body measurements,
// habits and their ticks. Devices keep them all and sync through the kit (kit/sync.js): POST
// /api/sync with changes of the kinds below; the latest change to a field wins.
//
// Meals are estimated by Claude (estimate.js) when there's a connection: the device sends the
// text to POST /api/estimate and writes the numbers into the meal itself, so an estimate is
// just another change. Meals you logged before are your meal library: the device offers them
// as you type and copies their numbers, without asking Claude again.

import { BadRequest } from './kit/errors.js';
import { cleanStamps, createSync, isoOrNull, text, UUID } from './kit/sync.js';

export { UUID };
export const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'];
export const QUALITIES = ['good', 'ok', 'poor'];
export const ESTIMATES = ['pending', 'done', 'failed', 'manual', 'foods'];
export const SOURCES = ['manual', 'garmin'];

// Every table: id from the device (UUID), the kit's seq, timestamps, trash (deleted_at), and
// purged = 1 once deleted for good (only the id is left).
const STAMPS = `
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    purged INTEGER NOT NULL DEFAULT 0,
    seq INTEGER NOT NULL`;

const SCHEMA = `
  -- A meal: what you wrote ("2 Brötchen mit Käse, Kaffee"), when, and the estimate.
  -- date 'YYYY-MM-DD', time 'HH:MM' (local). slot: breakfast | lunch | dinner | snack.
  -- kcal and protein (grams) are rough on purpose, and so is the rest of a label (grams, NUTRIENTS:
  -- fat, sat_fat, carbs, sugar, fiber, salt; added by addColumns). quality: good | ok | poor,
  -- quality_note one short reason. items: JSON [{ name, kcal, protein, …NUTRIENTS, quality }], its parts.
  -- estimate: pending (not yet asked) | done (Claude) | failed | manual (typed in or corrected)
  -- | foods (added up from your foods, below).
  CREATE TABLE IF NOT EXISTS meals (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL DEFAULT '',
    time TEXT,
    slot TEXT NOT NULL DEFAULT 'snack',
    text TEXT NOT NULL DEFAULT '',
    kcal INTEGER,
    protein INTEGER,
    quality TEXT,
    quality_note TEXT NOT NULL DEFAULT '',
    items TEXT NOT NULL DEFAULT '[]',
    estimate TEXT NOT NULL DEFAULT 'pending',${STAMPS}
  );

  -- Your foods ("Brötchen", "Gouda", "Club Sandwich" from "AH to go"): kcal, protein and the rest
  -- of the label, for one portion (basis 'portion') or for 100 g / 100 ml (basis '100', unit g | ml).
  -- A portion may have a name and a size (portion_name 'Stück', portion_amount 180, in the unit).
  -- Learned from Claude's parts and your own numbers, or added by hand; a meal made only of foods
  -- you have gets its numbers from them (estimate 'foods'). The newer columns: addColumns.
  CREATE TABLE IF NOT EXISTS foods (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    kcal INTEGER,
    protein INTEGER,${STAMPS}
  );

  -- Your own sports ("Laufen", "Bouldern", "Gym"), made as you go. icon: an emoji.
  CREATE TABLE IF NOT EXISTS sports (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT '',
    position REAL NOT NULL DEFAULT 0,${STAMPS}
  );

  -- A training session: sport, when, how long, how hard (effort 1–5), a note.
  -- sets: JSON [{ exercise, reps, weight }] for gym sessions (weight in kg).
  -- source: manual | garmin; garmin_id the activity there (so it comes in once).
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL DEFAULT '',
    time TEXT,
    sport_id TEXT,
    minutes INTEGER,
    effort INTEGER,
    note TEXT NOT NULL DEFAULT '',
    sets TEXT NOT NULL DEFAULT '[]',
    source TEXT NOT NULL DEFAULT 'manual',
    garmin_id TEXT,
    distance_m INTEGER,
    avg_hr INTEGER,
    kcal INTEGER,${STAMPS}
  );

  -- Body measurements: kind weight (kg), waist (cm), … one value per row.
  CREATE TABLE IF NOT EXISTS measurements (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'weight',
    value REAL,
    source TEXT NOT NULL DEFAULT 'manual',${STAMPS}
  );

  -- Your habits ("Wasser", "Dehnen"), ticked once a day
  CREATE TABLE IF NOT EXISTS habits (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT '',
    position REAL NOT NULL DEFAULT 0,${STAMPS}
  );

  -- A habit done on a day. Unticking deletes it. Two devices ticking the same day offline
  -- leave two rows: any one that isn't deleted counts.
  CREATE TABLE IF NOT EXISTS ticks (
    id TEXT PRIMARY KEY,
    habit_id TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL DEFAULT '',${STAMPS}
  );

  -- Garmin's values for a day (garmin.js writes them; devices only read). id: the date.
  -- as_of: how fresh Garmin's numbers are (the watch's last sync), raw: Garmin's answers (server only).
  CREATE TABLE IF NOT EXISTS days (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL DEFAULT '',
    steps INTEGER,
    active_kcal INTEGER,
    resting_kcal INTEGER,
    sleep_min INTEGER,
    sleep_score INTEGER,
    hrv INTEGER,
    hrv_status TEXT,
    rhr INTEGER,
    bb_high INTEGER,
    bb_low INTEGER,
    stress INTEGER,
    as_of TEXT,
    raw TEXT NOT NULL DEFAULT '{}',${STAMPS}
  );

  CREATE INDEX IF NOT EXISTS meals_seq ON meals (seq);
  CREATE INDEX IF NOT EXISTS days_seq ON days (seq);
  CREATE INDEX IF NOT EXISTS meals_date ON meals (date);
  CREATE INDEX IF NOT EXISTS foods_seq ON foods (seq);
  CREATE INDEX IF NOT EXISTS sports_seq ON sports (seq);
  CREATE INDEX IF NOT EXISTS sessions_seq ON sessions (seq);
  CREATE INDEX IF NOT EXISTS sessions_date ON sessions (date);
  CREATE INDEX IF NOT EXISTS measurements_seq ON measurements (seq);
  CREATE INDEX IF NOT EXISTS habits_seq ON habits (seq);
  CREATE INDEX IF NOT EXISTS ticks_seq ON ticks (seq);
`;

// What a row loses when it's deleted for good (the rest are numbers and dates)
const PURGE = {
  meals: "text = '', quality_note = '', items = '[]'",
  foods: "name = '', brand = '', portion_name = ''",
  sports: "name = ''",
  sessions: "note = '', sets = '[]'",
  measurements: 'value = NULL',
  habits: "name = ''",
  ticks: "habit_id = ''",
};

// The rest of a food label, in grams (kcal and protein have their own columns from the start)
export const NUTRIENTS = ['fat', 'sat_fat', 'carbs', 'sugar', 'fiber', 'salt'];
export const BASES = ['portion', '100'];
export const UNITS = ['g', 'ml'];

// Columns that came later: added to a database made before them, with their default
const LATER = {
  meals: NUTRIENTS.map((n) => `${n} REAL`),
  foods: [
    "brand TEXT NOT NULL DEFAULT ''",
    'quality TEXT',
    "basis TEXT NOT NULL DEFAULT 'portion'",
    "unit TEXT NOT NULL DEFAULT 'g'",
    "portion_name TEXT NOT NULL DEFAULT ''",
    'portion_amount REAL',
    ...NUTRIENTS.map((n) => `${n} REAL`),
  ],
};

function addColumns(db) {
  for (const [table, columns] of Object.entries(LATER)) {
    const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const column of columns) if (!have.has(column.split(' ')[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
  }
}

export function createPulsStore(db) {
  db.exec(SCHEMA);
  addColumns(db);

  const kinds = {
    meal: { table: 'meals', clean: cleanMealPatch, json: ['items'], out: outOf(['items']) },
    food: { table: 'foods', clean: cleanFoodPatch, out: outOf() },
    sport: { table: 'sports', clean: cleanSportPatch, out: outOf() },
    session: { table: 'sessions', clean: cleanSessionPatch, json: ['sets'], out: outOf(['sets']) },
    measurement: { table: 'measurements', clean: cleanMeasurementPatch, out: outOf() },
    habit: { table: 'habits', clean: cleanHabitPatch, out: outOf() },
    tick: { table: 'ticks', clean: cleanTickPatch, out: outOf() },
    // Garmin's days: written by the server only (putDay), so a device can't change them
    day: { table: 'days', clean: () => { throw new BadRequest('read_only'); }, out: dayOut, restore: { clean: cleanDayBackup, id: isRealDate, keep: true } },
  };
  const engine = createSync(db, { kinds });

  // POST /api/sync (kit/sync.js)
  const sync = (body) => engine.sync(body).answer;

  // Deleted for longer than `days`: gone for good (deleting keeps them a while for "undo" on other devices)
  function emptyOldTrash(days) {
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    engine.transaction(() => {
      for (const [table, blank] of Object.entries(PURGE)) {
        for (const row of db.prepare(`SELECT id FROM ${table} WHERE purged = 0 AND deleted_at IS NOT NULL AND deleted_at < ?`).all(cutoff)) {
          db.prepare(`UPDATE ${table} SET ${blank}, purged = 1, seq = ? WHERE id = ?`).run(engine.nextSeq(), row.id);
        }
      }
    });
  }

  // A day's meals: what was eaten and the totals
  function mealsOn(date) {
    return db.prepare('SELECT * FROM meals WHERE date = ? AND deleted_at IS NULL AND purged = 0 ORDER BY time, created_at')
      .all(date).map(kinds.meal.out);
  }

  // The items of a kind that aren't deleted, as devices get them; `where` narrows it down (for link.js)
  function live(kind, where = '1', ...params) {
    const { table, out } = kinds[kind];
    return db.prepare(`SELECT * FROM ${table} WHERE deleted_at IS NULL AND purged = 0 AND (${where})`).all(...params).map(out);
  }

  // Changes made on the server (Start logging a meal): the same checks as a device's, and the
  // devices get them with their next sync. [{ kind, id, patch }]; throws BadRequest if one isn't taken.
  function write(changes) {
    const { answer } = engine.sync({ database: engine.database, since: engine.currentSeq(), changes: changes.map((c) => ({ base_seq: 0, ...c })) });
    if (answer.rejected.length) throw new BadRequest(answer.rejected[0].error);
  }

  // Garmin's values for a day, as a whole: the row is replaced, and devices get it with their next sync
  const DAY_FIELDS = ['steps', 'active_kcal', 'resting_kcal', 'sleep_min', 'sleep_score', 'hrv', 'hrv_status', 'rhr', 'bb_high', 'bb_low', 'stress', 'as_of'];
  function putDay(date, values, raw = {}) {
    if (!isRealDate(date)) throw new BadRequest('bad_date');
    const at = new Date().toISOString();
    const cols = Object.fromEntries(DAY_FIELDS.map((k) => [k, values[k] ?? null]));
    engine.transaction(() => {
      const seq = engine.nextSeq();
      const exists = db.prepare('SELECT 1 FROM days WHERE id = ?').get(date);
      if (exists) {
        db.prepare(`UPDATE days SET ${DAY_FIELDS.map((k) => `${k} = ?`).join(', ')}, raw = ?, updated_at = ?, seq = ? WHERE id = ?`)
          .run(...DAY_FIELDS.map((k) => cols[k]), JSON.stringify(raw), at, seq, date);
      } else {
        db.prepare(`INSERT INTO days (id, date, ${DAY_FIELDS.join(', ')}, raw, created_at, updated_at, seq) VALUES (?, ?, ${DAY_FIELDS.map(() => '?').join(', ')}, ?, ?, ?, ?)`)
          .run(date, date, ...DAY_FIELDS.map((k) => cols[k]), JSON.stringify(raw), at, at, seq);
      }
    });
  }

  const dayOn = (date) => db.prepare('SELECT * FROM days WHERE id = ?').get(date) ?? null;

  // Every Garmin activity that is a session here, deleted ones too: one you deleted stays deleted
  const garminIds = () => new Set(db.prepare('SELECT garmin_id FROM sessions WHERE garmin_id IS NOT NULL').all().map((r) => r.garmin_id));

  // The names of your foods, deleted ones too (until gone for good): one you deleted isn't learned again
  const foodNames = () => db.prepare('SELECT name FROM foods WHERE purged = 0').all().map((r) => r.name);

  // POST /api/restore (kit/sync.js, restore): the kinds from a backup, each `${kind}s` as GET
  // /api/export.json has it, and also() for what isn't synced (the target). Garmin's days come back
  // too, but the ones here that the backup doesn't have stay: they are Garmin's, not yours.
  const restore = (backup, also) => engine.restore(Object.fromEntries(Object.keys(kinds).map((k) => [k, backup[`${k}s`] ?? []])), { also });

  return { sync, emptyOldTrash, mealsOn, live, write, putDay, dayOn, garminIds, foodNames, restore, kinds: Object.keys(kinds) };
}

// A Garmin day from a backup (devices can't write days, so only a restore does): the numbers as
// putDay keeps them; the day is its id
function cleanDayBackup(patch) {
  const out = {};
  for (const key of ['steps', 'active_kcal', 'resting_kcal', 'sleep_min', 'sleep_score', 'hrv', 'rhr', 'bb_high', 'bb_low', 'stress']) {
    if (!(key in patch)) continue;
    if (patch[key] !== null && !Number.isSafeInteger(patch[key])) throw new BadRequest(`bad_${key}`);
    out[key] = patch[key];
  }
  if ('hrv_status' in patch) out.hrv_status = patch.hrv_status === null ? null : text(patch.hrv_status, 'hrv_status', 40);
  if ('as_of' in patch) out.as_of = isoOrNull(patch.as_of, 'as_of');
  if ('date' in patch) {
    if (!isRealDate(patch.date)) throw new BadRequest('bad_date');
    out.date = patch.date;
  }
  return cleanStamps(patch, out);
}

// A Garmin day as devices get it: without Garmin's raw answers
function dayOut(row) {
  const { purged, raw, ...item } = row;
  return item;
}

// A row as devices get it: JSON columns parsed, nothing internal
function outOf(json = []) {
  return (row) => {
    if (row.purged) return { id: row.id, seq: row.seq, purged: true };
    const { purged, ...item } = row;
    for (const key of json) item[key] = JSON.parse(item[key] || '[]');
    return item;
  };
}

// --- checking what devices send ---

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// A day in the calendar: '2026-02-31' isn't (Date.parse would roll it over to March)
export function isRealDate(value) {
  if (!DATE.test(String(value))) return false;
  const [y, m, d] = String(value).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d;
}

function startPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new BadRequest('bad_patch');
  return {};
}

const date = (v, key = 'date') => {
  if (!isRealDate(v)) throw new BadRequest(`bad_${key}`);
  return v;
};
const time = (v) => {
  if (v !== null && !TIME.test(String(v))) throw new BadRequest('bad_time');
  return v;
};
const oneOf = (list, v, key, nullable = false) => {
  if (nullable && v === null) return null;
  if (!list.includes(v)) throw new BadRequest(`bad_${key}`);
  return v;
};
// A whole number from min to max (or null)
const int = (v, key, min, max) => {
  if (v === null) return null;
  if (!Number.isInteger(v) || v < min || v > max) throw new BadRequest(`bad_${key}`);
  return v;
};
// Any number from min to max (or null), to `digits` decimals
const num = (v, key, min, max, digits = 1) => {
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new BadRequest(`bad_${key}`);
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
const id = (v, key) => {
  if (v !== null && !UUID.test(String(v))) throw new BadRequest(`bad_${key}`);
  return v;
};
const position = (v) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadRequest('bad_position');
  return v;
};
const name = (v, max = 60) => {
  const out = text(v, 'name', max).trim();
  if (!out) throw new BadRequest('bad_name');
  return out;
};

// Claude's parts of a meal: [{ name, kcal, protein }]
export function cleanItems(items) {
  if (!Array.isArray(items) || items.length > 40) throw new BadRequest('bad_items');
  return items.map((it) => {
    if (!it || typeof it !== 'object') throw new BadRequest('bad_items');
    const out = {
      name: text(it.name ?? '', 'items', 120),
      kcal: int(Number.isFinite(it.kcal) ? Math.round(it.kcal) : null, 'items', 0, 20_000),
      protein: int(Number.isFinite(it.protein) ? Math.round(it.protein) : null, 'items', 0, 2000),
    };
    // The rest of the label and the part's quality only when known (older items have neither)
    for (const n of NUTRIENTS) if (it[n] != null) out[n] = num(Number.isFinite(it[n]) ? it[n] : NaN, 'items', 0, 2000);
    if (it.quality != null) out.quality = oneOf(QUALITIES, it.quality, 'items');
    return out;
  });
}

// The rest of the label in a patch: grams, one decimal, or null for unknown
function nutrients(patch, out) {
  for (const n of NUTRIENTS) if (n in patch) out[n] = num(patch[n], n, 0, 2000);
  return out;
}

export function cleanMealPatch(patch) {
  const out = startPatch(patch);
  if ('date' in patch) out.date = date(patch.date);
  if ('time' in patch) out.time = time(patch.time);
  if ('slot' in patch) out.slot = oneOf(SLOTS, patch.slot, 'slot');
  if ('text' in patch) out.text = text(patch.text, 'text', 1000);
  if ('kcal' in patch) out.kcal = int(patch.kcal, 'kcal', 0, 20_000);
  if ('protein' in patch) out.protein = int(patch.protein, 'protein', 0, 2000);
  if ('quality' in patch) out.quality = oneOf(QUALITIES, patch.quality, 'quality', true);
  if ('quality_note' in patch) out.quality_note = text(patch.quality_note, 'quality_note', 300);
  if ('items' in patch) out.items = cleanItems(patch.items);
  if ('estimate' in patch) out.estimate = oneOf(ESTIMATES, patch.estimate, 'estimate');
  nutrients(patch, out);
  return cleanStamps(patch, out);
}

export function cleanFoodPatch(patch) {
  const out = startPatch(patch);
  if ('name' in patch) out.name = name(patch.name, 120);
  if ('brand' in patch) out.brand = text(patch.brand, 'brand', 80).trim();
  if ('quality' in patch) out.quality = oneOf(QUALITIES, patch.quality, 'quality', true);
  if ('basis' in patch) out.basis = oneOf(BASES, patch.basis, 'basis');
  if ('unit' in patch) out.unit = oneOf(UNITS, patch.unit, 'unit');
  if ('portion_name' in patch) out.portion_name = text(patch.portion_name, 'portion_name', 40).trim();
  if ('portion_amount' in patch) {
    out.portion_amount = num(patch.portion_amount, 'portion_amount', 0, 5000);
    if (out.portion_amount === 0) throw new BadRequest('bad_portion_amount');
  }
  if ('kcal' in patch) out.kcal = int(patch.kcal, 'kcal', 0, 20_000);
  // Per 100 g a label says 11,3 g: one decimal here (a meal's protein stays whole)
  if ('protein' in patch) out.protein = num(patch.protein, 'protein', 0, 2000);
  nutrients(patch, out);
  return cleanStamps(patch, out);
}

export function cleanSportPatch(patch) {
  const out = startPatch(patch);
  if ('name' in patch) out.name = name(patch.name);
  if ('icon' in patch) out.icon = text(patch.icon, 'icon', 16);
  if ('position' in patch) out.position = position(patch.position);
  return cleanStamps(patch, out);
}

function cleanSets(sets) {
  if (!Array.isArray(sets) || sets.length > 200) throw new BadRequest('bad_sets');
  return sets.map((s) => {
    if (!s || typeof s !== 'object') throw new BadRequest('bad_sets');
    return {
      exercise: text(s.exercise ?? '', 'sets', 80),
      reps: int(s.reps ?? null, 'sets', 0, 10_000),
      weight: num(s.weight ?? null, 'sets', 0, 2000, 2),
    };
  });
}

export function cleanSessionPatch(patch) {
  const out = startPatch(patch);
  if ('date' in patch) out.date = date(patch.date);
  if ('time' in patch) out.time = time(patch.time);
  if ('sport_id' in patch) out.sport_id = id(patch.sport_id, 'sport_id');
  if ('minutes' in patch) out.minutes = int(patch.minutes, 'minutes', 0, 24 * 60);
  if ('effort' in patch) out.effort = int(patch.effort, 'effort', 1, 5);
  if ('note' in patch) out.note = text(patch.note, 'note', 5000);
  if ('sets' in patch) out.sets = cleanSets(patch.sets);
  if ('source' in patch) out.source = oneOf(SOURCES, patch.source, 'source');
  if ('garmin_id' in patch) {
    if (patch.garmin_id !== null && !/^\d{1,20}$/.test(String(patch.garmin_id))) throw new BadRequest('bad_garmin_id');
    out.garmin_id = patch.garmin_id === null ? null : String(patch.garmin_id);
  }
  if ('distance_m' in patch) out.distance_m = int(patch.distance_m, 'distance_m', 0, 1_000_000);
  if ('avg_hr' in patch) out.avg_hr = int(patch.avg_hr, 'avg_hr', 20, 250);
  if ('kcal' in patch) out.kcal = int(patch.kcal, 'kcal', 0, 20_000);
  return cleanStamps(patch, out);
}

export function cleanMeasurementPatch(patch) {
  const out = startPatch(patch);
  if ('date' in patch) out.date = date(patch.date);
  if ('kind' in patch) {
    if (!/^[a-z_]{1,20}$/.test(String(patch.kind))) throw new BadRequest('bad_kind');
    out.kind = patch.kind;
  }
  if ('value' in patch) out.value = num(patch.value, 'value', 0, 1000);
  if ('source' in patch) out.source = oneOf(SOURCES, patch.source, 'source');
  return cleanStamps(patch, out);
}

export function cleanHabitPatch(patch) {
  const out = startPatch(patch);
  if ('name' in patch) out.name = name(patch.name);
  if ('icon' in patch) out.icon = text(patch.icon, 'icon', 16);
  if ('position' in patch) out.position = position(patch.position);
  return cleanStamps(patch, out);
}

export function cleanTickPatch(patch) {
  const out = startPatch(patch);
  if ('habit_id' in patch) {
    if (!UUID.test(String(patch.habit_id))) throw new BadRequest('bad_habit_id');
    out.habit_id = patch.habit_id;
  }
  if ('date' in patch) out.date = date(patch.date);
  return cleanStamps(patch, out);
}
