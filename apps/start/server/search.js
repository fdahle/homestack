// Searching all apps at once: Start asks each app set up for Heute (Puls has nothing to find)
// GET /api/link/search?q=… over the Docker network (kit/links.js), all at the same time, and
// gives each a few seconds; a slow or broken one is named, the rest still come.
//
//   → { results: [{ app, hits: [{ id, title, detail, path, image?, url?, kind? }], more }] | [{ app, error }] }
//   In SOURCES order, apps without hits left out. Each app's answer is described in its README.

import { BadRequest } from './kit/errors.js';
import { askLink } from './kit/links.js';

const SKIP = ['puls'];

export function cleanQuery(raw) {
  const q = typeof raw === 'string' ? raw.trim() : '';
  if (q.length < 2 || q.length > 100) throw new BadRequest('bad_query');
  return q;
}

export async function searchAll(targets, rawQuery, { fetch, timeoutMs = 3000 } = {}) {
  const q = cleanQuery(rawQuery);
  const asked = await Promise.all(targets.filter((t) => !SKIP.includes(t.id)).map(async ({ id, target }) => {
    try {
      const answer = await askLink(target, `/api/link/search?q=${encodeURIComponent(q)}`, { fetch, timeoutMs });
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
