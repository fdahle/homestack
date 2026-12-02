// The link API for the other homestack apps, server to server (kit/links.js): over a shared
// Docker network, never through the login proxy, so it comes before the login and the token
// is the key. LINK_TOKEN holds one token per app that may ask (Stammtisch's TODO_LINK_TOKEN,
// Start's), separated by spaces. There is one library, so `?user=` is ignored.
//
//   GET /api/link/tasks?person=<friend id>   (Stammtisch, a friend's page)
//   → { tasks: [{ id, title, due_date, due_time, priority, done_at, list }] } (open ones, then the last 5 done)
//
//   GET /api/link/today   (Start, its overview of the day)
//   → { user: true, overdue, today, tasks: [{ id, title, due_date, due_time, priority, list, path }] }
//   overdue and today count the open tasks due before today and today; tasks lists the first 8
//   of them as Today shows them. path opens a task in To-do. Notes and subtasks stay here.

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink } from './kit/links.js';
import { localDate } from './db.js';

// store: from openDatabase(). token: one or more, separated by spaces.
export function mountLinkApi(app, { store, token = process.env.LINK_TOKEN || '', today = localDate }) {
  const tokens = linkTokens(token, { id: 'todo' });

  mountLink(app, '/api/link/tasks', (req) => {
    const person = Number(req.query.person);
    if (!Number.isInteger(person) || person < 1) throw new BadRequest('bad_person');
    const lists = store.tasks.listNames();
    return {
      tasks: store.tasks.tasksAbout(person).map((x) => ({
        id: x.id, title: x.title, due_date: x.due_date, due_time: x.due_time, priority: x.priority, done_at: x.done_at, list: lists.get(x.list_id) || null,
      })),
    };
  }, { tokens });

  mountLink(app, '/api/link/today', () => {
    const due = store.tasks.dueBy(today());
    // /task/<id> opens beside Today (web/src/router.js)
    return { user: true, ...due, tasks: due.tasks.map((x) => ({ ...x, path: `/task/${x.id}` })) };
  }, { tokens });
}
