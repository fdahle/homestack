import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameBirthday, withoutTwins } from './birthdays.js';

test('the same birthday: the day, the first name either way, the age when both have one', () => {
  assert.equal(sameBirthday({ name: 'Anna', date: '2026-12-12', age: 40 }, { name: 'Anna Müller', date: '2026-12-12', age: 40 }), true);
  assert.equal(sameBirthday({ name: 'jürgen', date: '2026-12-12' }, { name: 'Jurgen Schmidt', date: '2026-12-12', age: 60 }), true);
  assert.equal(sameBirthday({ name: 'Anna', date: '2026-12-12', age: 30 }, { name: 'Anna Müller', date: '2026-12-12', age: 40 }), false);
  assert.equal(sameBirthday({ name: 'Anna', date: '2026-12-13' }, { name: 'Anna', date: '2026-12-12' }), false);
});

test('Contacts\' birthday goes when Stammbaum has it; everything else stays', () => {
  const sections = [
    { app: 'contacts', data: { events: [{ id: 1 }], birthdays: [{ id: 1, name: 'Anna', date: '2026-12-12', age: 40 }, { id: 2, name: 'Ben', date: '2026-12-12' }] } },
    { app: 'stammbaum', data: { birthdays: [{ id: 'anna', name: 'Anna Müller', date: '2026-12-12', age: 40 }] } },
  ];
  const out = withoutTwins(sections);
  assert.deepEqual(out[0].data.birthdays.map((b) => b.name), ['Ben']);
  assert.deepEqual(out[0].data.events, [{ id: 1 }]);
  assert.equal(out[1], sections[1]);
  assert.equal(withoutTwins([sections[0]])[0], sections[0]);
});
