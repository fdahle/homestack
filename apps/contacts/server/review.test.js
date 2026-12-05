// The year in review (GET /api/review/:year) and all gift ideas (GET /api/gifts), db.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'contacts-review-'));
const store = await import('./db.js');

test('the year in review counts what happened that year: kinds, months, who most, who new, trips and places', () => {
  const anna = store.createFriend({ name: 'Anna', met_on: '2025-03' });
  const ben = store.createFriend({ name: 'Ben', relation: 'colleague' });
  const add = (title, kind, date, friends, extra = {}) => store.createEvent({ title, kind, status: 'done', date, ...extra }, friends);
  add('Kaffee', 'meet', '2025-01-10', [anna, ben], { place: 'Café Rot' });
  add('Kaffee', 'meet', '2025-01-20', [anna], { place: 'Café Rot' });
  add('Anruf', 'call', '2025-02-01', [anna]);
  add('Ostsee', 'trip', '2025-07-01', [anna], { end_date: '2025-07-05' });
  add('Notiz', 'note', '2025-08-01', [ben]); // not a meeting: not counted
  add('Letztes Jahr', 'meet', '2024-05-05', [ben]);
  store.createEvent({ title: 'Geplant', kind: 'meet', status: 'planned', date: '2025-09-01' }, [ben]); // never answered: not counted

  const r = store.yearReview(2025, '2026-01-15');
  assert.equal(r.total, 4);
  assert.deepEqual(r.kinds, { meet: 2, call: 1, trip: 1, party: 0 });
  assert.equal(r.months[0], 2);
  assert.equal(r.months[6], 1);
  assert.equal(r.people, 2);
  assert.deepEqual(r.top.map((x) => [x.friend.name, x.n]), [['Anna', 4], ['Ben', 1]]);
  assert.deepEqual(r.newPeople.map((f) => f.name), ['Anna']);
  assert.deepEqual(r.trips.map((t) => [t.title, t.end_date]), [['Ostsee', '2025-07-05']]);
  assert.deepEqual(r.places, [['Café Rot', 2]]);
  assert.deepEqual(r.years, [2025, 2024]);
  assert.equal(store.yearReview(2023, '2026-01-15').total, 0);
});

test('all gift ideas: not the given ones, not of archived people, the next birthday first', () => {
  const cara = store.createFriend({ name: 'Cara', birthday: '1990-12-20' });
  const dan = store.createFriend({ name: 'Dan', birthday: '--12-10' });
  const eve = store.createFriend({ name: 'Eve' });
  const old = store.createFriend({ name: 'Old', archived: 1 });
  store.addGift(cara, { title: 'Buch', occasion: null, given_on: null });
  store.addGift(cara, { title: 'Schal', occasion: 'Weihnachten', given_on: '2025-12-24' });
  store.addGift(dan, { title: 'Tee', occasion: null, given_on: null });
  store.addGift(eve, { title: 'Pflanze', occasion: null, given_on: null });
  store.addGift(old, { title: 'Nichts', occasion: null, given_on: null });
  const ideas = store.allGiftIdeas('2026-12-04');
  assert.deepEqual(ideas.map((g) => [g.friend.name, g.title, g.birthday?.days ?? null]), [['Dan', 'Tee', 6], ['Cara', 'Buch', 16], ['Eve', 'Pflanze', null]]);
  assert.equal(ideas[1].birthday.age, 36);
});

test('deleting someone takes the photos of the events that were only theirs', () => {
  const fritz = store.createFriend({ name: 'Fritz' });
  const gina = store.createFriend({ name: 'Gina' });
  const alone = store.createEvent({ title: 'Allein', kind: 'meet', status: 'done', date: '2026-01-01' }, [fritz]);
  const shared = store.createEvent({ title: 'Zusammen', kind: 'meet', status: 'done', date: '2026-01-02' }, [fritz, gina]);
  store.addEventPhoto(alone, `e${alone}-aaaaaaaa.jpg`);
  store.addEventPhoto(shared, `e${shared}-bbbbbbbb.jpg`);
  assert.deepEqual(store.deleteFriend(fritz), [`e${alone}-aaaaaaaa.jpg`]);
  assert.equal(store.getEvent(alone), undefined);
  assert.equal(store.getEvent(shared).photos.length, 1);
});
