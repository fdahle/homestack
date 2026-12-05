// Restoring a backup (POST /api/restore, db.js restoreAll): what GET /api/export.json gave comes back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'contacts-restore-'));
const store = await import('./db.js');

// As GET /api/export.json has it, through JSON like the file
const exported = () => JSON.parse(JSON.stringify({ app: 'contacts', exportedAt: store.now(), ...store.exportAll() }));
const sorted = (rows) => [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const comparable = ({ exportedAt, ...backup }) => Object.fromEntries(Object.entries(backup).map(([k, v]) => [k, Array.isArray(v) ? sorted(v) : v]));
const empty = { app: 'contacts' };

test('a backup comes back as it was exported, ids and all (and backups from when it was Stammtisch or People too)', () => {
  const anna = store.createFriend({ name: 'Anna', nickname: 'Anni', birthday: '1990-05-04', contact_weeks: 6, archived: 0 });
  const ben = store.createFriend({ name: 'Ben', city: 'Köln', relation: 'colleague', company: 'Acme', role: 'Lead' });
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
  assert.equal(store.getFriend(ben).company, 'Acme');
  assert.equal(store.getFriend(ben).relation, 'colleague');

  // Backups made when the app was called Stammtisch or People still restore cleanly
  for (const app of ['stammtisch', 'people']) {
    store.restoreAll(empty);
    store.restoreAll({ ...backup, app });
    assert.equal(store.listFriends().length, 2, app);
  }
});

test('a photo that isn’t here, or names another folder, is left out', () => {
  const backup = exported();
  backup.friends[0].photo_file = 'elsewhere.jpg';
  backup.friends[1].photo_file = '../contacts.db';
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

test('a backup with photos brings the photo files back, of people and events; a strange name is refused', () => {
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const cara = store.createFriend({ name: 'Cara' });
  const party = store.createEvent({ title: 'Feier', kind: 'party', status: 'done', date: '2026-10-10' }, [cara]);
  writeFileSync(join(store.PHOTO_DIR, `${cara}-abcdefgh.jpg`), jpg);
  store.setFriendPhoto(cara, `${cara}-abcdefgh.jpg`);
  writeFileSync(join(store.PHOTO_DIR, `e${party}-ijklmnop.jpg`), jpg);
  store.addEventPhoto(party, `e${party}-ijklmnop.jpg`);
  const backup = JSON.parse(JSON.stringify({ app: 'contacts', ...store.exportAll({ withPhotos: true }) }));
  assert.deepEqual(Object.keys(backup.photos).sort(), [`${cara}-abcdefgh.jpg`, `e${party}-ijklmnop.jpg`]);

  // Everything gone, the files too (as the server deletes removedPhotos)
  const { removedPhotos } = store.restoreAll(empty);
  for (const file of removedPhotos) rmSync(join(store.PHOTO_DIR, file));
  assert.ok(!existsSync(join(store.PHOTO_DIR, `e${party}-ijklmnop.jpg`)));

  store.restoreAll(backup);
  assert.equal(store.getFriend(cara).photo_file, `${cara}-abcdefgh.jpg`);
  assert.deepEqual(store.getEvent(party).photos.map((p) => p.file), [`e${party}-ijklmnop.jpg`]);
  assert.deepEqual(readFileSync(join(store.PHOTO_DIR, `e${party}-ijklmnop.jpg`)), jpg);

  assert.throws(() => store.restoreAll({ ...backup, photos: { '../contacts.db': jpg.toString('base64') } }), { code: 'bad_backup' });
  assert.throws(() => store.restoreAll({ ...backup, photos: { '5-abcdefgh.jpg': Buffer.from('no image').toString('base64') } }), { code: 'bad_backup' });
});
