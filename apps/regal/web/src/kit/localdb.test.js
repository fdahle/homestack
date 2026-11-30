// Copied from kit/web/localdb.test.js by kit/sync.mjs. Change it there, not here.
// Runs as web/src/kit/localdb.test.js in the offline apps (npm test in To-do and Notizbuch),
// against a tiny stand-in for IndexedDB that knows only versions and store names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openLocal } from './localdb.js';

const databases = new Map(); // name → { version, stores }
const versionsAsked = [];
globalThis.indexedDB = {
  open(name, version) {
    versionsAsked.push(version);
    const request = {};
    setTimeout(() => {
      let db = databases.get(name);
      const current = db?.version ?? 0;
      const wanted = version ?? (current || 1);
      if (wanted < current) {
        request.error = Object.assign(new Error('lower version'), { name: 'VersionError' });
        return request.onerror();
      }
      if (!db) databases.set(name, (db = { version: 0, stores: new Set() }));
      request.result = { get version() { return db.version; }, objectStoreNames: { contains: (s) => db.stores.has(s) }, createObjectStore: (s) => db.stores.add(s), close() {} };
      if (wanted > current) {
        db.version = wanted;
        request.onupgradeneeded();
      }
      request.onsuccess();
    });
    return request;
  },
};

test('openLocal: a device from before a new store gets it (To-do’s areas), one version up', async () => {
  databases.set('todo-1', { version: 1, stores: new Set(['tasks', 'lists', 'outbox', 'meta']) });
  versionsAsked.length = 0;
  await openLocal('todo-1', ['tasks', 'lists', 'areas', 'outbox', 'meta']);
  assert.deepEqual([...databases.get('todo-1').stores].sort(), ['areas', 'lists', 'meta', 'outbox', 'tasks']);
  assert.equal(databases.get('todo-1').version, 2);
  assert.deepEqual(versionsAsked, [undefined, 2]);
  // Next time it opens as it is
  versionsAsked.length = 0;
  await openLocal('todo-1', ['tasks', 'lists', 'areas', 'outbox', 'meta']);
  assert.deepEqual(versionsAsked, [undefined]);
});

test('openLocal: a new device gets every store in version 1', async () => {
  await openLocal('todo-2', ['tasks', 'outbox', 'meta']);
  assert.deepEqual(databases.get('todo-2'), { version: 1, stores: new Set(['tasks', 'outbox', 'meta']) });
});
