// The link API for Start, server to server (kit/links.js): over a shared Docker network, never
// through the login proxy, so it comes before the login and the token is the key (LINK_TOKEN,
// or the one from HOMESTACK_LINK_SECRET). There is one library, so `?user=` is ignored.
//
//   GET /api/link/today[?area=<name>]
//   → { notes: [{ id, title, snippet, color, labels, checks, path }], pinned, areas: [names],
//       area: <name> | null, area_missing?: <name> }
//   The pinned notes (the last changed first, at most 6; `pinned` counts all of them): the title,
//   the start of the text without its Markdown, the checklist as { done, total } (or null) and
//   path, which opens the note. With an area (Start in work mode: "Arbeit"), only the notes with
//   one of its labels, as Notizbuch shows them with that area picked; an area that isn't there
//   is named in area_missing, and all pinned notes come. Pictures and files stay here.
//
//   POST /api/link/note  { text, title?, area? }  a new note with that text (and title), and the
//   area's first label → the card above again, + added: { id, label, path }
//
//   GET /api/link/notes?ids=<id>,<id>   (Calendar, the notes of its meetings; at most 50)
//   → { notes: [{ id, title, snippet, checks, archived, path }] }; notes in the trash or gone are left out
//
//   GET /api/link/search?q=<text>[&area=<name>]   (Start, its search across the apps; 2 to 100 characters)
//   → { hits: [{ id, title, detail, path }], more }: notes whose title, text or labels have the
//   words (no case, accents or umlauts, search.js), at most 6, archived ones after the others;
//   more counts the rest. title: the note's, or the start of its text; detail: the start of the
//   text. Notes in the trash are left out. With an area (Start in work mode), only the notes with
//   one of its labels; an area that isn't there filters nothing, as on the card.

import { randomUUID } from 'node:crypto';
import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink, mountLinkAction } from './kit/links.js';
import { search, searchQuery } from './search.js';

const MAX_SHOWN = 6;
const MAX_TEXT = 20_000;

// The first words of the text, as plain text: no #, -, [ ], >, **, line-break backslashes or links' addresses
export function snippet(body, max = 140) {
  const text = String(body)
    .split('\n')
    .map((line) => line.replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+\[[ xX]\]\s*|[-*+]\s+|\d+[.)]\s+)/, ''))
    // a backslash at the end of a line is Markdown's line break
    .map((line) => line.replace(/\\$/, ''))
    .join(' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

// The checklist's ticks: { done, total }, or null without one
export function checks(body) {
  const boxes = String(body).match(/^\s*[-*+]\s+\[[ xX]\]/gm) || [];
  if (!boxes.length) return null;
  return { done: boxes.filter((b) => /\[[xX]\]/.test(b)).length, total: boxes.length };
}

// store: from openDatabase(). token: one or more, separated by spaces.
export function mountLinkApi(app, { notes, token = process.env.LINK_TOKEN || '' }) {
  const tokens = linkTokens(token, { id: 'notizbuch' });

  function areaNamed(name) {
    const want = typeof name === 'string' ? name.trim().toLowerCase() : '';
    return want ? notes.liveAreas().find((a) => a.name.toLowerCase() === want) || null : null;
  }

  // A note is in an area when it has one of its labels (any case), like on the devices.
  // Without an area (or one that isn't there) every note is in.
  function inArea(area) {
    const labels = area ? new Set(area.members.map((m) => m.toLowerCase())) : null;
    return (n) => !labels || n.labels.some((l) => labels.has(l.toLowerCase()));
  }

  function card(areaName) {
    const asked = typeof areaName === 'string' ? areaName.trim() : '';
    const area = areaNamed(asked);
    const pinned = notes.pinnedNotes().filter(inArea(area));
    return {
      notes: pinned.slice(0, MAX_SHOWN).map((n) => ({
        id: n.id, title: n.title, snippet: snippet(n.body), color: n.color, labels: n.labels, checks: checks(n.body), path: `/note/${n.id}`,
      })),
      pinned: pinned.length,
      areas: notes.liveAreas().map((a) => a.name),
      area: area?.name ?? null,
      ...(asked && !area && { area_missing: asked.slice(0, 40) }),
    };
  }

  mountLink(app, '/api/link/today', (req) => card(req.query.area), { tokens });

  mountLinkAction(app, '/api/link/note', (req) => {
    const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
    if (!text || text.length > MAX_TEXT) throw new BadRequest('bad_text');
    // With an area, its first label, like a new note on a device with that area shown
    const title = typeof req.body.title === 'string' ? req.body.title.trim().slice(0, 300) : '';
    const label = areaNamed(req.body.area)?.members[0] ?? null;
    const at = new Date().toISOString();
    const id = randomUUID();
    notes.write([{ kind: 'note', id, patch: { title, body: text, labels: label ? [label] : [], created_at: at, updated_at: at } }]);
    return { ...card(req.body.area), added: { id, label, path: `/note/${id}` } };
  }, { tokens });

  mountLink(app, '/api/link/search', (req) => {
    const q = searchQuery(req.query.q);
    if (!q) throw new BadRequest('bad_query');
    // Without a title, the start of the text is the title and there is no line under it
    const titled = (n) => n.title.trim() || snippet(n.body, 80);
    return search(q, notes.searchable().filter(inArea(areaNamed(req.query.area))), {
      titles: titled,
      other: (n) => [n.body, ...n.labels],
      later: (n) => Boolean(n.archived_at),
      hit: (n) => ({ id: n.id, title: titled(n), detail: n.title.trim() ? snippet(n.body, 100) : '', path: `/note/${n.id}` }),
    });
  }, { tokens });

  mountLink(app, '/api/link/notes', (req) => {
    const ids = String(req.query.ids || '').split(',').map((id) => id.trim()).filter(Boolean);
    if (ids.length > 50) throw new BadRequest('too_many');
    return {
      notes: notes.notesById(ids).filter((n) => !n.deleted_at).map((n) => ({
        id: n.id, title: n.title, snippet: snippet(n.body), checks: checks(n.body), archived: Boolean(n.archived_at), path: `/note/${n.id}`,
      })),
    };
  }, { tokens });
}
