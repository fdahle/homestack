// Restoring a backup (POST /api/restore, db.js restoreAll): what GET /api/export.json gave comes back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'stammtisch-restore-'));
const store = await import('./db.js');

// As GET /api/export.json has it, through JSON like the file
const exported = () => JSON.parse(JSON.stringify({ app: 'stammtisch', exportedAt: store.now(), ...store.exportAll() }));
const sorted = (rows) => [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const comparable = ({ exportedAt, ...backup }) => Object.fromEntries(Object.entries(backup).map(([k, v]) => [k, Array.isArray(v) ? sorted(v) : v]));
const empty = { app: 'stammtisch' };

test('a backup comes back as it was exported, ids and all', () => {
  const anna = store.createFriend({ name: 'Anna', nickname: 'Anni', birthday: '1990-05-04', contact_weeks: 6, archived: 0 });
  const ben = store.createFriend({ name: 'Ben', city: 'Köln' });
  writeFileSync(join(store.PHOTO_DIR, 'anna.jpg'), 'jpg');
  store.setFriendPhoto(anna, 'anna.jpg');
  store.setFriendCircles(anna, ['Uni', 'Klettern']);
  store.setFriendCircles(ben, ['Uni']);
  store.addFact(anna, { label: 'Partner', value: 'Chris', category: 'family' });
  store.addGift(ben, { title: 'Buch', occasion: 'Geburtstag', given_on: null });
  store.createEvent({ title: 'Kochen', kind: 'meet', status: 'done', date: '2026-11-01', place: 'bei Anna' }, [anna, ben]);
  store.createEvent({ title: 'Urlaub', kind: 'trip', status: 'idea' }, [ben]);
  const backup = exported();

  assert.deepEqual(store.restoreAll(empty).removedPhotos, ['anna.jpg']);
  assert.equal(store.listFriends().length, 0);
  const { counts } = store.restoreAll(backup);
  assert.equal(counts.friends, 2);
  assert.deepEqual(comparable(exported()), comparable(backup));
  assert.equal(store.getFriend(anna).name, 'Anna', 'the same id, so To-do and Fernweh still find her');
});

test('a photo that isn’t here, or names another folder, is left out', () => {
  const backup = exported();
  backup.friends[0].photo_file = 'elsewhere.jpg';
  backup.friends[1].photo_file = '../stammtisch.db';
  store.restoreAll(backup);
  assert.deepEqual(store.listFriends().map((f) => f.photo_file), [null, null]);
});

test('a broken backup changes nothing', () => {
  const before = comparable(exported());
  const backup = exported();
  assert.throws(() => store.restoreAll({ ...backup, app: 'todo' }), { code: 'not_a_backup' });
  assert.throws(() => store.restoreAll({ ...backup, events: [{ ...backup.events[0], kind: 'dance' }] }), { code: 'bad_backup', detail: 'events 1: kind' });
  assert.throws(() => store.restoreAll({ ...backup, friends: [{ id: 1, name: 7 }] }), { code: 'bad_backup', detail: 'friends 1: name' });
  // A fact of a friend who isn't in the file: the database says no
  assert.throws(() => store.restoreAll({ ...backup, facts: [{ id: 1, friend_id: 999, value: 'x' }] }), { code: 'bad_backup' });
  assert.throws(() => store.restoreAll({ ...backup, friends: [{ id: 5 }] }), { code: 'bad_backup' });
  assert.deepEqual(comparable(exported()), before);
});
