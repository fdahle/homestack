// Accent/umlaut-folding search, filtering and sorting for the notes list.
// Matches server/search.js: case, diacritics and ß→ss don't count ("muller" finds "Müller",
// "strasse" finds "Straße").

import { checklistCount, firstLine, plainText } from './markdown.js';

export const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss');

export const SORT_MODES = ['updated', 'created', 'title'];

export function noteMatches(note, { query = '', label = '', color = '', files = false, checks = false, fileNames = [] } = {}) {
  if (label && !note.labels.includes(label)) return false;
  if (color && note.color !== color) return false;
  if (files && !fileNames.length) return false;
  if (checks && !checklistCount(note.body)) return false;

  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = norm([note.title, plainText(note.body), ...note.labels, ...fileNames].join('\n'));
  return words.every((w) => text.includes(w));
}

const sortTitle = (n) => (n.title || firstLine(n.body) || '').trim();

export function noteComparator(sort = 'updated', { trash = false } = {}) {
  if (sort === 'created') {
    return (a, b) => (b.created_at || '').localeCompare(a.created_at || '') || (b.updated_at || '').localeCompare(a.updated_at || '');
  }
  if (sort === 'title') {
    return (a, b) => {
      const ta = sortTitle(a);
      const tb = sortTitle(b);
      if (!ta && tb) return 1;
      if (ta && !tb) return -1;
      return ta.localeCompare(tb, undefined, { sensitivity: 'base', numeric: true }) || (b.updated_at || '').localeCompare(a.updated_at || '');
    };
  }
  if (trash) {
    return (a, b) => (b.deleted_at || b.updated_at || '').localeCompare(a.deleted_at || a.updated_at || '');
  }
  return (a, b) => (b.updated_at || '').localeCompare(a.updated_at || '');
}
