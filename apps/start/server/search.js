// Searching all apps at once: Start asks each app set up for Heute
// GET /api/link/search?q=… over the Docker network (kit/links.js), all at the same time, and
// gives each a few seconds; a slow or broken one is named, the rest still come.
//
//   → { results: [{ app, hits: [{ id, title, detail, path, image?, url?, kind? }], more }] | [{ app, error }] }
//   In SOURCES order, apps without hits left out. Each app's answer is described in its README.
//   In a mode: the apps hidden in that mode's layout aren't asked (work: no films, games or
//   books), To-do and Notizbuch are asked for that mode's area, Calendar and Contacts with ?mode=
//   (Contacts: colleagues only at work).

import { BadRequest } from './kit/errors.js';
import { askLink } from './kit/links.js';
import { AREA_APPS, MODE_APPS } from './today.js';

export function cleanQuery(raw) {
  const q = typeof raw === 'string' ? raw.trim() : '';
  if (q.length < 2 || q.length > 100) throw new BadRequest('bad_query');
  return q;
}

export function filterTargets(targets, { exclude = [], apps = null } = {}) {
  let list = targets;
  if (Array.isArray(apps)) {
    const allow = new Set(apps);
    list = list.filter((t) => allow.has(t.id));
  }
  if (exclude?.length) {
    const skip = new Set(exclude);
    list = list.filter((t) => !skip.has(t.id));
  }
  return list;
}

export async function searchAll(targets, rawQuery, { fetch, timeoutMs = 3000, exclude = [], apps = null, mode = '', area = '' } = {}) {
  const q = cleanQuery(rawQuery);
  const selected = filterTargets(targets, { exclude, apps });
  const extra = (id) => (AREA_APPS.includes(id) && area ? `&area=${encodeURIComponent(area)}` : MODE_APPS.includes(id) && mode ? `&mode=${encodeURIComponent(mode)}` : '');
  const asked = await Promise.all(selected.map(async ({ id, target }) => {
    try {
      const answer = await askLink(target, `/api/link/search?q=${encodeURIComponent(q)}${extra(id)}`, { fetch, timeoutMs });
      return { app: id, hits: Array.isArray(answer.hits) ? answer.hits.slice(0, 6) : [], more: Number(answer.more) || 0 };
    } catch (err) {
      // An app without the search yet answers 404: nothing to find there, not an error
      if (err.status === 404 || /too old for this link|answered 404/.test(err.message)) return { app: id, hits: [], more: 0 };
      console.warn(`Search: ${err.message}`);
      return { app: id, error: 'unreachable' };
    }
  }));
  return { results: asked.filter((r) => r.error || r.hits.length) };
}
