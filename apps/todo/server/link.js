// The link API for the other homestack apps, server to server (kit/links.js): over a shared
// Docker network, never through the login proxy, so it comes before the login and the token
// is the key. LINK_TOKEN holds one token per app that may ask (Stammtisch's TODO_LINK_TOKEN,
// Start's), separated by spaces. The account is the one with the name asked for (behind
// Authelia it's the same name in every app); an unknown name gets empty lists and user: false.
//
//   GET /api/link/tasks?person=<friend id>&user=<username>   (Stammtisch, a friend's page)
//   → { tasks: [{ id, title, due_date, due_time, priority, done_at, list }] } (open ones, then the last 5 done)
//
//   GET /api/link/today?user=<username>   (Start, its overview of the day)
//   → { user: true, overdue, today, tasks: [{ id, title, due_date, due_time, priority, list, path }] }
//   overdue and today count the open tasks due before today and today; tasks lists the first 8
//   of them as Today shows them. path opens a task in To-do. Notes and subtasks stay here.

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink } from './kit/links.js';
import { localDate } from './db.js';

// store: from openDatabase(). token: one or more, separated by spaces.
export function mountLinkApi(app, { store, token = process.env.LINK_TOKEN || '', today = localDate }) {
  const tokens = linkTokens(token);
  const account = (req) => store.users.getUserByName(String(req.query.user || ''));

  mountLink(app, '/api/link/tasks', (req) => {
    const person = Number(req.query.person);
    if (!Number.isInteger(person) || person < 1) throw new BadRequest('bad_person');
    const user = account(req);
    if (!user) return { tasks: [], user: false };
    const lists = store.tasks.listNames(user.id);
    return {
      tasks: store.tasks.tasksAbout(user.id, person).map((x) => ({
        id: x.id, title: x.title, due_date: x.due_date, due_time: x.due_time, priority: x.priority, done_at: x.done_at, list: lists.get(x.list_id) || null,
      })),
    };
  }, { tokens });

  mountLink(app, '/api/link/today', (req) => {
    const user = account(req);
    if (!user) return { user: false, overdue: 0, today: 0, tasks: [] };
    const due = store.tasks.dueBy(user.id, today());
    // /task/<id> opens beside Today (web/src/router.js)
    return { user: true, ...due, tasks: due.tasks.map((x) => ({ ...x, path: `/task/${x.id}` })) };
  }, { tokens });
}

// Who may see your friends from Stammtisch (GET /api/people, "@Anna"). Stammtisch is yours
// alone, while To-do may have more accounts (Authelia: the family), so by default only the
// admin: the account named ADMIN_USER, or without one the oldest account (the first login).
// PEOPLE_USERS (usernames, separated by commas or spaces) lets others see them too.
// → (user) => true/false
export function friendsAccess(store, { adminUser = process.env.ADMIN_USER || '', peopleUsers = process.env.PEOPLE_USERS || '' } = {}) {
  const allowed = new Set(String(peopleUsers).split(/[\s,]+/).filter(Boolean).map((name) => name.toLowerCase()));
  return (user) => {
    if (!user) return false;
    if (allowed.has(String(user.username).toLowerCase())) return true;
    const admin = (adminUser && store.users.getUserByName(adminUser)) || store.db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get();
    return admin?.id === user.id;
  };
}
