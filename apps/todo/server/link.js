// The link API for the other homestack apps, server to server (kit/links.js): over a shared
// Docker network, never through the login proxy, so it comes before the login and the token
// is the key. LINK_TOKEN holds one token per app that may ask (Contacts' TODO_LINK_TOKEN,
// Start's), separated by spaces. There is one library, so `?user=` is ignored.
//
//   GET /api/link/tasks?person=<friend id>   (Contacts, a friend's page)
//   → { tasks: [{ id, title, due_date, due_time, priority, done_at, list }] } (open ones, then the last 5 done)
//
//   GET /api/link/today[?area=<name>]   (Start, its overview of the day)
//   → { user: true, overdue, today, tasks: [{ id, title, due_date, due_time, deadline, overdue, priority, list, path }],
//       areas: [names], area: <name> | null, area_missing?: <name> }
//   The tasks on To-do's Today page (web/src/lib/when.js): reminder (due_date) or deadline today
//   or earlier, or back from waiting. overdue counts those past their deadline, today the rest;
//   tasks lists the first 8 as Today shows them, `overdue` on each one past its deadline. path
//   opens a task in To-do. Notes and subtasks stay here.
//   With an area (Start in work mode: "Arbeit"), only the tasks in its lists, like To-do itself
//   shows them; an area that isn't there is named in area_missing, and all tasks come.
//
//   GET /api/link/search?q=<text>[&area=<name>]   (Start, its search across the apps; 2 to 100 characters)
//   → { hits: [{ id, title, detail, path }], more }: tasks whose title or note has the words (no
//   case, accents or umlauts, search.js), at most 6, the open ones before the done ones; more
//   counts the rest. detail: the list and the date ("Haushalt · 2026-12-04"), "erledigt" first for
//   a done one. The note itself stays here.
//
//   GET /api/link/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD   (Calendar, the calendar; at most 120 days)
//   → { events: [{ id, title, date, time, detail, path }] }: the open tasks then, on their reminder's
//     day or else their deadline (time: the reminder's or null; detail: the list). With ?area= only
//     that area's, as above.
//
// Start also writes, each answering with the card above again (same `area` in the body):
//   POST /api/link/task  { text, area?, due_date?, people? }  a task from one line, read like To-do's
//        own field ("Zahnarzt Fr 14:30 !! #Arbeit"); without a list, the area's first one. due_date
//        sets the day outright; people: friends from Contacts ([{ id, name }], "Geschenk für Anna").
//        Without people, "@Anna" in the text links her (asked from Contacts, as the quick add does).
//        With people, an open task of the same title about the same friend is not made twice.
//        → + added: { title, due_date, due_time, list, existing? }
//   POST /api/link/done  { id, area? }    ticks it off (a repeating one moves on, as in To-do) → + undo: {…}
//   POST /api/link/undo  { undo, area? }  takes that back: `undo` as /done sent it

import { randomUUID } from 'node:crypto';
import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink, mountLinkAction } from './kit/links.js';
import { localDate } from './db.js';
import { isRealDate, UUID } from './tasks.js';
import { search, searchQuery } from './search.js';
// The same reading of a line and the same repeats as on the devices (the image copies web/src/lib)
import { parseQuick } from '../web/src/lib/quick.js';
import { anchored, nextRound } from '../web/src/lib/repeat.js';

// ?from=…&to=… for the calendar: real days, `to` not before `from`, at most 120 days apart
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function range({ from, to } = {}) {
  const ok = (d) => typeof d === 'string' && DAY_RE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (!ok(from) || !ok(to) || to < from || Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 120 * 86_400_000) throw new BadRequest('bad_range');
  return { from, to };
}

// store: from openDatabase(). token: one or more, separated by spaces.
// people: async () => the contacts from Contacts ([{ id, name, nickname, archived }]), for "@Anna"
// in a task Start sends
export function mountLinkApi(app, { store, token = process.env.LINK_TOKEN || '', today = localDate, people = async () => [] }) {
  const tokens = linkTokens(token, { id: 'todo' });
  const tasks = store.tasks;

  mountLink(app, '/api/link/tasks', (req) => {
    const person = Number(req.query.person);
    if (!Number.isInteger(person) || person < 1) throw new BadRequest('bad_person');
    const lists = tasks.listNames();
    return {
      tasks: tasks.tasksAbout(person).map((x) => ({
        id: x.id, title: x.title, due_date: x.due_date, due_time: x.due_time, priority: x.priority, done_at: x.done_at, list: lists.get(x.list_id) || null,
      })),
    };
  }, { tokens });

  // The area asked for, by its name (any case), or null
  function areaNamed(name) {
    const want = typeof name === 'string' ? name.trim().toLowerCase() : '';
    return want ? tasks.liveAreas().find((a) => a.name.toLowerCase() === want) || null : null;
  }

  function card(areaName) {
    const asked = typeof areaName === 'string' ? areaName.trim() : '';
    const area = areaNamed(asked);
    const due = tasks.dueBy(today(), 8, area ? new Set(area.members) : null);
    return {
      user: true,
      ...due,
      // /task/<id> opens beside Today (web/src/router.js)
      tasks: due.tasks.map((x) => ({ ...x, path: `/task/${x.id}` })),
      areas: tasks.liveAreas().map((a) => a.name),
      area: area?.name ?? null,
      ...(asked && !area && { area_missing: asked.slice(0, 40) }),
    };
  }

  mountLink(app, '/api/link/today', (req) => card(req.query.area), { tokens });

  mountLink(app, '/api/link/search', (req) => {
    const q = searchQuery(req.query.q);
    if (!q) throw new BadRequest('bad_query');
    const lists = tasks.listNames();
    // In Start's work mode: only the area's tasks (?area=, as for the card)
    const area = areaNamed(req.query.area);
    const found = area ? tasks.searchable().filter((x) => area.members.includes(x.list_id)) : tasks.searchable();
    return search(q, found, {
      titles: (x) => x.title,
      other: (x) => [x.note],
      later: (x) => Boolean(x.done_at),
      hit: (x) => ({
        id: x.id,
        title: x.title,
        detail: [x.done_at && 'erledigt', lists.get(x.list_id), x.due_date].filter(Boolean).join(' · '),
        path: `/task/${x.id}`,
      }),
    });
  }, { tokens });

  mountLink(app, '/api/link/calendar', (req) => {
    const { from, to } = range(req.query);
    const area = areaNamed(req.query.area);
    const lists = tasks.listNames();
    return {
      events: tasks.dueBetween(from, to).filter((x) => !area || area.members.includes(x.list_id)).map((x) => ({
        id: x.id, title: x.title, date: x.due_date, time: x.due_time ?? null, detail: lists.get(x.list_id) || '', path: `/task/${x.id}`,
      })),
    };
  }, { tokens });

  const stamp = () => {
    const at = new Date().toISOString();
    return { created_at: at, updated_at: at };
  };

  mountLinkAction(app, '/api/link/task', async (req) => {
    const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
    if (!text || text.length > 500) throw new BadRequest('bad_text');
    const lists = tasks.liveLists();
    // "@Anna" in the line: someone from Contacts, as in the quick add here (only asked when there's an @)
    const known = req.body.people === undefined && text.includes('@') ? (await people()).filter((p) => !p.archived) : [];
    const { title, fields } = parseQuick(text, { today: today(), lists, people: known });
    if (!title.trim()) throw new BadRequest('bad_text');
    // Without a #list: the area's first list, like a new task in To-do with that area shown
    const area = areaNamed(req.body.area);
    const areaList = area?.members.find((id) => lists.some((l) => l.id === id)) ?? null;
    const patch = { title: title.trim(), ...(areaList && { list_id: areaList }), ...fields, ...stamp() };
    if (req.body.due_date !== undefined) {
      if (!isRealDate(req.body.due_date)) throw new BadRequest('bad_due_date');
      patch.due_date = req.body.due_date;
    }
    const existing = (same) => {
      const list = lists.find((l) => l.id === same.list_id)?.name ?? null;
      return { ...card(req.body.area), added: { title: same.title, due_date: same.due_date, due_time: same.due_time ?? null, list, existing: true } };
    };
    if (req.body.people !== undefined) {
      if (!Array.isArray(req.body.people) || req.body.people.length > 5) throw new BadRequest('bad_people');
      patch.people = req.body.people; // checked like a device's change (cleanTaskPatch)
      // The same task about the same friend, still open: that one (a second tap on Start's gift)
      const same = patch.people.length && tasks.tasksAbout(patch.people[0].id)
        .find((x) => !x.done_at && x.title.toLowerCase() === patch.title.toLowerCase());
      if (same) return existing(same);
    } else if (req.body.due_date !== undefined) {
      // A gift for someone from Stammbaum (no one to link): the same open task on the same day once
      const same = tasks.searchable().find((x) => !x.done_at && x.due_date === patch.due_date && x.title.toLowerCase() === patch.title.toLowerCase());
      if (same) return existing(same);
    }
    if (patch.repeat) patch.repeat = anchored(patch.repeat, patch.due_date);
    tasks.write([{ kind: 'task', id: randomUUID(), patch }]);
    const list = lists.find((l) => l.id === patch.list_id)?.name ?? null;
    return { ...card(req.body.area), added: { title: patch.title, due_date: patch.due_date ?? null, due_time: patch.due_time ?? null, list } };
  }, { tokens });

  // Like completeTask on the devices (web/src/store/tasks.js): a repeating task leaves a done
  // copy behind and moves to its next date (its deadline as far) with its subtasks open again
  mountLinkAction(app, '/api/link/done', (req) => {
    const task = UUID.test(String(req.body.id)) ? tasks.liveTask(req.body.id) : null;
    if (!task || task.done_at) throw new BadRequest('bad_task');
    const at = new Date().toISOString();
    let undo;
    if (task.repeat && task.due_date) {
      const { id, seq, created_at, updated_at, deleted_at, ...fields } = task;
      const copy = randomUUID();
      tasks.write([
        { kind: 'task', id: copy, patch: { ...fields, repeat: null, remind: false, done_at: at, ...stamp() } },
        { kind: 'task', id, patch: { ...nextRound(task, today()), updated_at: at } },
      ]);
      undo = { id, copy, due_date: task.due_date, deadline: task.deadline, wait_until: task.wait_until, subtasks: task.subtasks };
    } else {
      tasks.write([{ kind: 'task', id: task.id, patch: { done_at: at, updated_at: at } }]);
      undo = { id: task.id };
    }
    return { ...card(req.body.area), undo };
  }, { tokens });

  mountLinkAction(app, '/api/link/undo', (req) => {
    const undo = req.body.undo && typeof req.body.undo === 'object' ? req.body.undo : {};
    const task = UUID.test(String(undo.id)) ? tasks.liveTask(undo.id) : null;
    if (!task) throw new BadRequest('bad_task');
    const at = new Date().toISOString();
    if (undo.copy !== undefined) {
      const copy = UUID.test(String(undo.copy)) ? tasks.liveTask(undo.copy) : null;
      if (!copy) throw new BadRequest('bad_task');
      // Checked like a device's change (cleanTaskPatch): a wrong date or subtask is refused
      tasks.write([
        { kind: 'task', id: copy.id, patch: { deleted_at: at, updated_at: at } },
        {
          kind: 'task',
          id: task.id,
          patch: { due_date: undo.due_date, deadline: undo.deadline ?? null, wait_until: undo.wait_until ?? null, subtasks: undo.subtasks, updated_at: at },
        },
      ]);
    } else {
      tasks.write([{ kind: 'task', id: task.id, patch: { done_at: null, updated_at: at } }]);
    }
    return card(req.body.area);
  }, { tokens });
}
