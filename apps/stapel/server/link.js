// The link API for Start, server to server (kit/links.js): over a shared Docker network, never
// through the login proxy, so it comes before the login and the token is the key (LINK_TOKEN,
// or the one from HOMESTACK_LINK_SECRET). There is one library, so `?user=` is ignored.
//
//   GET /api/link/today
//   → { next: [{ id, series, number, title, cover, path }], unread_owned }
//   next: what Continue reading on Stapel's home shows, the first 5: per series you've started,
//   the first issue you own and haven't read, the series read in last first. cover is Stapel's
//   own address for it (loaded with your login there), or null; path opens the issue.
//
//   POST /api/link/done  { id }    marks the issue read → the card again, + undo: { id }
//   POST /api/link/undo  { undo }  unread again
//
//   GET /api/link/search?q=<text>
//   → { hits: [{ id, title, detail, path, image? }], more }
//   Start's search over all the apps: the series in your collection by name (id 'series-<id>',
//   detail: publisher and years, path /series/<id>) and issues by title (id 'issue-<id>', detail:
//   "series #number", path /issue/<id>, image: the cover if Stapel has one), ignoring case, accents
//   and umlauts; at most 6, the name starting with q first; more: how many further ones match.
//   q from 2 to 100 characters, else a 400 (bad_query).

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink, mountLinkAction } from './kit/links.js';

export function mountLinkApi(app, { store, token = process.env.LINK_TOKEN || '' }) {
  const tokens = linkTokens(token, { id: 'stapel' });

  const card = () => ({
    next: store.continueReading(5).map((i) => ({
      id: i.id, series: i.series_name, number: i.number, title: i.title || '', cover: i.cover_file ? `/covers/${i.cover_file}` : null, path: `/issue/${i.id}`,
    })),
    unread_owned: store.homeStats().unread_owned,
  });

  mountLink(app, '/api/link/today', () => card(), { tokens });

  mountLink(app, '/api/link/search', (req) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2 || q.length > 100) throw new BadRequest('bad_query');
    return store.searchCollection(q);
  }, { tokens });

  const issue = (id) => {
    const found = Number.isInteger(id) && id > 0 ? store.getIssue(id) : null;
    if (!found) throw new BadRequest('bad_issue');
    return found;
  };

  mountLinkAction(app, '/api/link/done', (req) => {
    const found = issue(req.body.id);
    if (found.read_at) throw new BadRequest('bad_issue');
    store.setStatus([found.id], { read: true });
    return { ...card(), undo: { id: found.id } };
  }, { tokens });

  mountLinkAction(app, '/api/link/undo', (req) => {
    store.setStatus([issue(req.body.undo?.id).id], { read: false });
    return card();
  }, { tokens });
}
