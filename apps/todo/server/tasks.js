// Tasks and lists. Devices keep them all and sync through the kit (kit/sync.js): POST
// /api/sync with changes of the kinds `task`, `list` and `area` (a group of lists,
// kit/areas.js), the latest change to a field wins.

import { BadRequest } from './kit/errors.js';
import { cleanStamps, createSync, dropUserIdColumn, isoOrNull, text, UUID } from './kit/sync.js';
import { areaKind } from './kit/areas.js';
import { checkBackup } from './kit/backup.js';
// Which tasks are on Today, as on the devices (the image copies web/src/lib)
import { byToday, isOverdue, onToday } from '../web/src/lib/when.js';

// An area's member: a list's id
const listId = (value) => {
  if (!UUID.test(String(value))) throw new BadRequest('bad_members');
  return String(value);
};

export { UUID };
export const COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'];

const LISTS_SCHEMA = `
  -- Your own lists ("Haushalt", "Arbeit"). Tasks without a list are in the inbox.
  -- position: the order in the sidebar. purged = 1: deleted for good, only the id is left.
  CREATE TABLE IF NOT EXISTS lists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    color TEXT,
    position REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    purged INTEGER NOT NULL DEFAULT 0,
    seq INTEGER NOT NULL
  );
`;

const TASKS_SCHEMA = `
  -- due_date: 'YYYY-MM-DD', due_time: 'HH:MM' (both local, the server's TZ): the reminder, when
  --   you want to do it. From that day on the task is on Today; a time pings then, a day without
  --   one comes in the morning overview.
  -- deadline: 'YYYY-MM-DD', when it really has to be done. Only a deadline makes a task overdue.
  -- wait_until: 'YYYY-MM-DD': waiting (for feedback, say), out of Today and the lists and in
  --   "Wartet" until that day, then back on Today.
  -- repeat: JSON { unit: day|week|month|year, every, weekdays?: [1..7], day?, from: due|done }.
  --   Ticking off a repeating task moves it to its next date (and keeps a done copy).
  -- priority: 0 none, 1 low, 2 medium, 3 high. subtasks: JSON [{ id, title, done }].
  -- remind: 1 = a push at due_time. done_at / deleted_at: when (NULL: not).
  -- people: JSON [{ id, name }], friends from Contacts ("@Anna"); the name is kept so it
  --   still shows without Contacts.
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    list_id TEXT,
    title TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    due_date TEXT,
    due_time TEXT,
    deadline TEXT,
    wait_until TEXT,
    repeat TEXT,
    priority INTEGER NOT NULL DEFAULT 0,
    subtasks TEXT NOT NULL DEFAULT '[]',
    people TEXT NOT NULL DEFAULT '[]',
    remind INTEGER NOT NULL DEFAULT 1,
    done_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    purged INTEGER NOT NULL DEFAULT 0,
    seq INTEGER NOT NULL
  );
`;

export function createTaskStore(db) {
  db.exec(LISTS_SCHEMA);
  db.exec(TASKS_SCHEMA);
  const taskColumns = db.prepare('PRAGMA table_info(tasks)').all().map((c) => c.name);
  if (!taskColumns.includes('people')) db.exec("ALTER TABLE tasks ADD COLUMN people TEXT NOT NULL DEFAULT '[]'");
  if (!taskColumns.includes('deadline')) db.exec('ALTER TABLE tasks ADD COLUMN deadline TEXT');
  if (!taskColumns.includes('wait_until')) db.exec('ALTER TABLE tasks ADD COLUMN wait_until TEXT');
  dropUserIdColumn(db, {
    table: 'lists',
    create: LISTS_SCHEMA,
    columns: ['id', 'name', 'color', 'position', 'created_at', 'updated_at', 'deleted_at', 'purged', 'seq'],
  });
  dropUserIdColumn(db, {
    table: 'tasks',
    create: TASKS_SCHEMA,
    columns: ['id', 'list_id', 'title', 'note', 'due_date', 'due_time', 'deadline', 'wait_until', 'repeat', 'priority', 'subtasks', 'people', 'remind', 'done_at', 'created_at', 'updated_at', 'deleted_at', 'purged', 'seq'],
  });
  db.exec(`
    CREATE INDEX IF NOT EXISTS lists_seq ON lists (seq);
    CREATE INDEX IF NOT EXISTS tasks_seq ON tasks (seq);
    CREATE INDEX IF NOT EXISTS tasks_open ON tasks (done_at, due_date);
  `);

  let engine;
  function purgeTask(row) {
    db.prepare("UPDATE tasks SET title = '', note = '', subtasks = '[]', people = '[]', repeat = NULL, purged = 1, seq = ? WHERE id = ?")
      .run(engine.nextSeq(), row.id);
  }

  const kinds = {
    task: {
      table: 'tasks',
      clean: cleanTaskPatch,
      json: ['repeat', 'subtasks', 'people'],
      bool: ['remind'],
      out: taskOut,
      apply({ row, patch, write }) {
        if (patch.purge) {
          if (row) purgeTask(row);
          return {};
        }
        write(patch);
        return {};
      },
    },
    list: { table: 'lists', clean: cleanListPatch, out: listOut },
    area: areaKind(db, { member: listId }),
  };
  engine = createSync(db, { kinds });

  // POST /api/sync (kit/sync.js)
  const sync = (body) => engine.sync(body).answer;

  // Deleted for longer than `days`: gone for good (deleting keeps them a while for "undo" on other devices)
  function emptyOldTrash(days) {
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    engine.transaction(() => {
      for (const row of db.prepare('SELECT id FROM tasks WHERE purged = 0 AND deleted_at IS NOT NULL AND deleted_at < ?').all(cutoff)) {
        db.prepare("UPDATE tasks SET title = '', note = '', subtasks = '[]', people = '[]', repeat = NULL, purged = 1, seq = ? WHERE id = ?").run(engine.nextSeq(), row.id);
      }
      for (const row of db.prepare('SELECT id FROM lists WHERE purged = 0 AND deleted_at IS NOT NULL AND deleted_at < ?').all(cutoff)) {
        db.prepare("UPDATE lists SET name = '', purged = 1, seq = ? WHERE id = ?").run(engine.nextSeq(), row.id);
      }
      for (const row of db.prepare('SELECT id FROM areas WHERE purged = 0 AND deleted_at IS NOT NULL AND deleted_at < ?').all(cutoff)) {
        db.prepare("UPDATE areas SET name = '', members = '[]', purged = 1, seq = ? WHERE id = ?").run(engine.nextSeq(), row.id);
      }
    });
  }

  // --- for reminders and the calendar ---

  // Open tasks with a date of any kind: reminder, deadline or waiting (the ones without are never
  // on Today or in the calendar)
  const openTasks = () =>
    db.prepare(`SELECT * FROM tasks WHERE done_at IS NULL AND deleted_at IS NULL AND purged = 0
                AND (due_date IS NOT NULL OR deadline IS NOT NULL OR wait_until IS NOT NULL)
                ORDER BY coalesce(due_date, deadline), due_time`)
      .all().map(taskOut);

  // Open tasks with a reminder whose time lies between `from` and `to` ('YYYY-MM-DDTHH:MM', local).
  // One that is waiting stays quiet until its day.
  const remindersBetween = (from, to) =>
    db.prepare(`SELECT * FROM tasks WHERE done_at IS NULL AND deleted_at IS NULL AND purged = 0 AND remind = 1
                AND due_time IS NOT NULL AND (due_date || 'T' || due_time) > ? AND (due_date || 'T' || due_time) <= ?
                AND (wait_until IS NULL OR wait_until <= due_date)`)
      .all(from, to).map(taskOut);

  // The open tasks on To-do's Today page (web/src/lib/when.js), in its order: past their deadline
  // first, then the rest, each most important first
  const todayTasks = (today) =>
    db.prepare(`SELECT * FROM tasks WHERE done_at IS NULL AND deleted_at IS NULL AND purged = 0
                AND (due_date <= ? OR deadline <= ? OR wait_until <= ?) ORDER BY created_at, rowid`)
      .all(today, today, today).map(taskOut).filter((x) => onToday(x, today)).sort(byToday(today));

  // For Contacts (link.js, /api/link/tasks): a friend's tasks, open ones first, then the
  // last few done
  function tasksAbout(personId) {
    const about = `deleted_at IS NULL AND purged = 0
      AND EXISTS (SELECT 1 FROM json_each(tasks.people) WHERE json_extract(value, '$.id') = ?)`;
    const open = db.prepare(`SELECT * FROM tasks WHERE ${about} AND done_at IS NULL ORDER BY due_date IS NULL, due_date, due_time, priority DESC`).all(personId);
    const done = db.prepare(`SELECT * FROM tasks WHERE ${about} AND done_at IS NOT NULL ORDER BY done_at DESC LIMIT 5`).all(personId);
    return [...open, ...done].map(taskOut);
  }

  const listNames = () => new Map(db.prepare('SELECT id, name FROM lists WHERE purged = 0').all().map((l) => [l.id, l.name]));

  // For Start's overview (link.js, /api/link/today): the tasks on To-do's Today page, in its
  // order (todayTasks). overdue: past their deadline. Subtasks live inside their task, so they
  // don't show on their own. `limit` are listed; the counts are of all of them.
  // `only`: just the tasks in these lists (an area's, a Set of ids), or all of them without.
  function dueBy(today, limit = 8, only = null) {
    const rows = todayTasks(today).filter((r) => !only || only.has(r.list_id));
    const lists = listNames();
    const overdue = rows.filter((r) => isOverdue(r, today)).length;
    return {
      overdue,
      today: rows.length - overdue,
      tasks: rows.slice(0, limit).map((r) => ({
        id: r.id,
        title: r.title,
        due_date: r.due_date,
        due_time: r.due_time,
        deadline: r.deadline,
        overdue: isOverdue(r, today),
        priority: r.priority,
        list: lists.get(r.list_id) || null,
      })),
    };
  }

  // For Calendar (link.js, /api/link/calendar): open tasks between `from` and `to`, on their
  // reminder's day, or on their deadline when they have no reminder; by date and time
  const dueBetween = (from, to) =>
    db.prepare(`SELECT id, list_id, title, coalesce(due_date, deadline) AS day, due_time, priority FROM tasks
      WHERE done_at IS NULL AND deleted_at IS NULL AND purged = 0 AND coalesce(due_date, deadline) BETWEEN ? AND ?
      ORDER BY day, due_time IS NULL, due_time, priority DESC LIMIT 500`).all(from, to)
      .map(({ day, ...x }) => ({ ...x, due_date: day }));

  // For Start's search (link.js, /api/link/search): the tasks that are there (not in the trash),
  // the open ones first as To-do lists them (by date), then the done ones, the last done first
  const searchable = () =>
    db.prepare(`SELECT id, list_id, title, note, due_date, done_at FROM tasks WHERE deleted_at IS NULL AND purged = 0
      ORDER BY done_at IS NOT NULL, due_date IS NULL, due_date, due_time, priority DESC, done_at DESC, created_at DESC`).all();

  // --- for Start, which adds and ticks off tasks from its overview (link.js) ---

  const liveLists = () => db.prepare('SELECT id, name FROM lists WHERE purged = 0 AND deleted_at IS NULL ORDER BY position, name').all();
  const liveAreas = () => db.prepare('SELECT * FROM areas WHERE purged = 0 AND deleted_at IS NULL ORDER BY position, name').all().map(kinds.area.out);
  // A task that is there (not in the trash, not deleted for good), as devices get it
  const liveTask = (id) => {
    const row = db.prepare('SELECT * FROM tasks WHERE id = ? AND purged = 0 AND deleted_at IS NULL').get(String(id));
    return row ? taskOut(row) : null;
  };

  // Changes made on the server: the same checks as a device's, and the devices get them with
  // their next sync. [{ kind, id, patch }]; throws BadRequest if one isn't taken.
  function write(changes) {
    const { answer } = engine.sync({ database: engine.database, since: engine.currentSeq(), changes: changes.map((c) => ({ base_seq: 0, ...c })) });
    if (answer.rejected.length) throw new BadRequest(answer.rejected[0].error);
  }

  // GET /api/export.json: the lists, tasks and areas, as devices get them, without the trash
  function exportAll() {
    const live = ({ table, out }) => db.prepare(`SELECT * FROM ${table} WHERE deleted_at IS NULL AND purged = 0 ORDER BY created_at`).all().map(out);
    return { lists: live(kinds.list), tasks: live(kinds.task), areas: live(kinds.area) };
  }

  // POST /api/restore: a file from exportAll put back (kit/sync.js, restore): its lists, tasks and
  // areas as they were, what isn't in it into the trash. Devices get it all with their next sync.
  function restore(backup) {
    checkBackup(backup, 'todo');
    return engine.restore({ list: backup.lists ?? [], task: backup.tasks ?? [], area: backup.areas ?? [] });
  }

  return { sync, emptyOldTrash, openTasks, remindersBetween, todayTasks, listNames, tasksAbout, dueBy, dueBetween, searchable, liveLists, liveAreas, liveTask, write, exportAll, restore };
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

export function cleanRepeat(repeat) {
  if (repeat === null) return null;
  if (!repeat || typeof repeat !== 'object' || Array.isArray(repeat)) throw new BadRequest('bad_repeat');
  const unit = repeat.unit;
  const every = Number(repeat.every ?? 1);
  if (!['day', 'week', 'month', 'year'].includes(unit) || !Number.isInteger(every) || every < 1 || every > 365) throw new BadRequest('bad_repeat');
  const out = { unit, every, from: repeat.from === 'done' ? 'done' : 'due' };
  if (unit === 'week' && repeat.weekdays != null) {
    if (!Array.isArray(repeat.weekdays) || !repeat.weekdays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) throw new BadRequest('bad_repeat');
    const days = [...new Set(repeat.weekdays)].sort();
    if (days.length) out.weekdays = days;
  }
  if ((unit === 'month' || unit === 'year') && repeat.day != null) {
    if (!Number.isInteger(repeat.day) || repeat.day < 1 || repeat.day > 31) throw new BadRequest('bad_repeat');
    out.day = repeat.day;
  }
  return out;
}

function cleanSubtasks(subtasks) {
  if (!Array.isArray(subtasks) || subtasks.length > 200) throw new BadRequest('bad_subtasks');
  return subtasks.map((s) => {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id || s.id.length > 40) throw new BadRequest('bad_subtasks');
    return { id: s.id, title: text(s.title ?? '', 'subtasks', 500), done: Boolean(s.done) };
  });
}

// Friends from Contacts: their id there and their name
function cleanPeople(people) {
  if (!Array.isArray(people) || people.length > 20) throw new BadRequest('bad_people');
  const seen = new Set();
  return people.flatMap((p) => {
    if (!p || typeof p !== 'object' || !Number.isInteger(p.id) || p.id < 1) throw new BadRequest('bad_people');
    if (seen.has(p.id)) return [];
    seen.add(p.id);
    return [{ id: p.id, name: text(p.name ?? '', 'people', 200) }];
  });
}

export function cleanTaskPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new BadRequest('bad_patch');
  if (patch.purge === true) return { purge: true };
  const out = {};
  if ('title' in patch) out.title = text(patch.title, 'title', 500);
  if ('note' in patch) out.note = text(patch.note, 'note', 20_000);
  if ('list_id' in patch) {
    if (patch.list_id !== null && !UUID.test(String(patch.list_id))) throw new BadRequest('bad_list_id');
    out.list_id = patch.list_id;
  }
  if ('due_date' in patch) {
    if (patch.due_date !== null && !isRealDate(patch.due_date)) throw new BadRequest('bad_due_date');
    out.due_date = patch.due_date;
  }
  if ('due_time' in patch) {
    if (patch.due_time !== null && !TIME.test(String(patch.due_time))) throw new BadRequest('bad_due_time');
    out.due_time = patch.due_time;
  }
  for (const key of ['deadline', 'wait_until']) {
    if (!(key in patch)) continue;
    if (patch[key] !== null && !isRealDate(patch[key])) throw new BadRequest(`bad_${key}`);
    out[key] = patch[key];
  }
  if ('repeat' in patch) out.repeat = cleanRepeat(patch.repeat);
  if ('priority' in patch) {
    if (![0, 1, 2, 3].includes(patch.priority)) throw new BadRequest('bad_priority');
    out.priority = patch.priority;
  }
  if ('subtasks' in patch) out.subtasks = cleanSubtasks(patch.subtasks);
  if ('people' in patch) out.people = cleanPeople(patch.people);
  if ('remind' in patch) out.remind = Boolean(patch.remind);
  if ('done_at' in patch) out.done_at = isoOrNull(patch.done_at, 'done_at');
  return cleanStamps(patch, out);
}

export function cleanListPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new BadRequest('bad_patch');
  const out = {};
  if ('name' in patch) {
    out.name = text(patch.name, 'name', 60).trim();
    if (!out.name) throw new BadRequest('bad_name');
  }
  if ('color' in patch) {
    if (patch.color !== null && !COLORS.includes(patch.color)) throw new BadRequest('bad_color');
    out.color = patch.color;
  }
  if ('position' in patch) {
    if (typeof patch.position !== 'number' || !Number.isFinite(patch.position)) throw new BadRequest('bad_position');
    out.position = patch.position;
  }
  return cleanStamps(patch, out);
}

export function taskOut(row) {
  if (row.purged) return { id: row.id, seq: row.seq, purged: true };
  return {
    id: row.id,
    list_id: row.list_id,
    title: row.title,
    note: row.note,
    due_date: row.due_date,
    due_time: row.due_time,
    deadline: row.deadline ?? null,
    wait_until: row.wait_until ?? null,
    repeat: row.repeat ? JSON.parse(row.repeat) : null,
    priority: row.priority,
    subtasks: JSON.parse(row.subtasks),
    people: JSON.parse(row.people || '[]'),
    remind: Boolean(row.remind),
    done_at: row.done_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
    seq: row.seq,
  };
}

export function listOut(row) {
  if (row.purged) return { id: row.id, seq: row.seq, purged: true };
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    position: row.position,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
    seq: row.seq,
  };
}
