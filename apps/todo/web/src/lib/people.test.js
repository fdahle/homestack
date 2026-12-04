import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPerson, handles, mentionAt, suggestPeople } from './people.js';
import { parseQuick } from './quick.js';

const people = [
  { id: 1, name: 'Anna Schmidt', nickname: 'Anni' },
  { id: 2, name: 'Anna Berg', nickname: null },
  { id: 3, name: 'Ben Müller', nickname: null },
  { id: 4, name: 'Old Friend', nickname: null, archived: true },
];

test('handles: the first name when it is only theirs, else nickname or full name', () => {
  const h = handles(people);
  assert.equal(h.get(1), 'Anni');
  assert.equal(h.get(2), 'AnnaBerg');
  assert.equal(h.get(3), 'Ben');
  assert.equal(h.has(4), false);
});

test('findPerson: exact ways, a unique start, never a guess between two', () => {
  assert.equal(findPerson('anni', people)?.id, 1);
  assert.equal(findPerson('AnnaBerg', people)?.id, 2);
  assert.equal(findPerson('ben', people)?.id, 3);
  assert.equal(findPerson('Be', people)?.id, 3);
  assert.equal(findPerson('anna', people), null);
  assert.equal(findPerson('old', people), null);
});

test('suggestions and the mention being typed', () => {
  assert.deepEqual(suggestPeople('an', people).map((p) => p.id), [2, 1]);
  assert.deepEqual(suggestPeople('mü', people).map((p) => p.id), [3]);
  assert.deepEqual(mentionAt('Geschenk für @An', 16), { start: 13, word: 'An' });
  assert.equal(mentionAt('mail@example', 12), null);
});

test('quick add: @Ben becomes a friend on the task, the title keeps the name', () => {
  const r = parseQuick('Geschenk für @Ben morgen', { today: '2026-11-21', people });
  assert.equal(r.title, 'Geschenk für Ben');
  assert.deepEqual(r.fields.people, [{ id: 3, name: 'Ben Müller' }]);
  assert.equal(r.fields.due_date, '2026-11-22');
  assert.ok(r.chips.some((c) => c.kind === 'person'));
});

test('quick add: an @word that is no one stays as it is; tapped away, all stay text', () => {
  const r = parseQuick('Frage @Anna und @Anni', { today: '2026-11-21', people });
  assert.equal(r.title, 'Frage @Anna und Anni');
  assert.deepEqual(r.fields.people, [{ id: 1, name: 'Anna Schmidt' }]);
  const kept = parseQuick('Frage @Anni', { today: '2026-11-21', people, skip: ['person'] });
  assert.equal(kept.title, 'Frage @Anni');
  assert.equal(kept.fields.people, undefined);
  assert.equal(parseQuick('Frage @Anni', { today: '2026-11-21' }).title, 'Frage @Anni');
});

test('quick add: dismissing one @person chip keeps the other people', () => {
  const r = parseQuick('Treffen mit @Anni und @Ben', { today: '2026-11-21', people, skip: ['person:1'] });
  assert.equal(r.title, 'Treffen mit @Anni und Ben');
  assert.deepEqual(r.fields.people, [{ id: 3, name: 'Ben Müller' }]);
  assert.deepEqual(r.chips.map((c) => c.person.id), [3]);
});

test('suggestions fold accents and umlauts', () => {
  assert.deepEqual(suggestPeople('mu', people).map((p) => p.id), [3]);
});
