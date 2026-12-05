// Friends from Contacts in a task: "@Anna" in the quick add, the names on the task.
// people: [{ id, name, nickname, archived }] (server.js, GET /api/people).

import { norm as fold } from './search.js';

const norm = (s) => fold(s).replace(/\s+/g, '');
const firstName = (p) => String(p.name || '').trim().split(/\s+/)[0] || '';

// The ways to write someone: nickname, first name, full name without spaces
function keys(p) {
  return [...new Set([p.nickname, firstName(p), p.name].map(norm).filter(Boolean))];
}

// What "@…" to write for each friend so it means only them: the first name or nickname when
// no one else has it, else the full name without spaces. → Map(id → handle)
export function handles(people) {
  const active = people.filter((p) => !p.archived);
  const count = new Map();
  for (const p of active) for (const k of keys(p)) count.set(k, (count.get(k) || 0) + 1);
  const unique = (s) => norm(s) && count.get(norm(s)) === 1;
  const out = new Map();
  for (const p of active) {
    const pick = [firstName(p), p.nickname].find(unique) || String(p.name || '').replace(/\s+/g, '');
    out.set(p.id, pick);
  }
  return out;
}

// The friend a word after "@" means, or null: written exactly one of their ways (and no one
// else's), else the only one whose way starts with it
export function findPerson(word, people) {
  const w = norm(word);
  if (!w) return null;
  const active = people.filter((p) => !p.archived);
  const exact = active.filter((p) => keys(p).includes(w));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const starts = active.filter((p) => keys(p).some((k) => k.startsWith(w)));
  return starts.length === 1 ? starts[0] : null;
}

// Suggestions for what's typed after "@": the friends whose name, nickname or a word of their
// name starts with it, closest first
export function suggestPeople(prefix, people, max = 6) {
  const w = norm(prefix);
  const words = (p) => [p.nickname, ...String(p.name || '').split(/\s+/), p.name].map(norm).filter(Boolean);
  return people
    .filter((p) => !p.archived && (!w || words(p).some((k) => k.startsWith(w))))
    .sort((a, b) => Number(!keys(a).some((k) => k.startsWith(w))) - Number(!keys(b).some((k) => k.startsWith(w))) || a.name.localeCompare(b.name))
    .slice(0, max);
}

// "@Anna" in a line: [{ index, length, word }]
export function mentions(text) {
  return [...String(text).matchAll(/(?<!\S)@([\p{L}\p{N}_.-]+)/gu)].map((m) => ({ index: m.index, length: m[0].length, word: m[1].replace(/[.]+$/, '') }));
}

// The "@…" being typed where the caret is (for the suggestions): { start, word } or null
export function mentionAt(text, caret) {
  const before = String(text).slice(0, caret);
  const m = /(?:^|\s)@([\p{L}\p{N}_.-]*)$/u.exec(before);
  return m ? { start: caret - m[1].length - 1, word: m[1] } : null;
}
