// Copied from kit/web/localdb.js by kit/sync.mjs. Change it there, not here.
// A device's copy of an app's data, in IndexedDB: a few small promise helpers, no library.
// Each store is keyed by `id`, except `meta` by `key`. Without IndexedDB (some private
// windows) it falls back to memory, so the app still works until the page is closed.

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

// One open request. version: none for whatever the database has now (a new one gets 1).
// Missing stores are made when the version goes up.
function openOnce(name, stores, version) {
  const request = version ? indexedDB.open(name, version) : indexedDB.open(name);
  request.onupgradeneeded = () => {
    for (const store of stores) {
      if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, { keyPath: store === 'meta' ? 'key' : 'id' });
    }
  };
  // Another tab still has the old version open; it closes on its versionchange (below)
  request.onblocked = () => console.warn(`IndexedDB ${name}: waiting for another tab to let go`);
  return done(request);
}

const hasAll = (db, stores) => stores.every((s) => db.objectStoreNames.contains(s));

// Opens the database as it is, and when the app has added a store since (To-do's and
// Notizbuch's areas), once more one version up, which makes the missing ones.
async function openWithStores(name, stores) {
  for (let tries = 0; tries < 3; tries++) {
    const db = await openOnce(name, stores);
    if (hasAll(db, stores)) return db;
    const version = db.version + 1;
    db.close();
    try {
      const upgraded = await openOnce(name, stores, version);
      if (hasAll(upgraded, stores)) return upgraded;
      upgraded.close();
    } catch (err) {
      // Another tab went up meanwhile (VersionError): look again
      if (err?.name !== 'VersionError') throw err;
    }
  }
  throw new Error(`IndexedDB ${name}: the stores could not be made`);
}

// stores: the names, e.g. ['tasks', 'lists', 'outbox', 'meta']. A store added later is made
// on the next open, on devices that already have the database too.
export async function openLocal(name, stores) {
  let db;
  try {
    db = await openWithStores(name, stores);
  } catch (err) {
    console.warn('No IndexedDB, the data is kept in memory only:', err);
    return memoryLocal(stores);
  }
  // Another tab wants a newer version (it has new stores) or deletes the database (logged out
  // there): let go, and load the page again, so this tab doesn't go on with a closed database
  db.onversionchange = () => {
    db.close();
    window.location.reload();
  };

  function write(store, fn) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      fn(tx.objectStore(store));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  return {
    all: (store) => done(db.transaction(store).objectStore(store).getAll()),
    get: (store, key) => done(db.transaction(store).objectStore(store).get(key)),
    // values: one object or a list; plain data only (no Vue proxies, see plain())
    put: (store, values) => write(store, (s) => [values].flat().forEach((v) => s.put(v))),
    remove: (store, keys) => write(store, (s) => [keys].flat().forEach((k) => s.delete(k))),
    close: () => db.close(),
  };
}

function memoryLocal(stores) {
  const data = Object.fromEntries(stores.map((s) => [s, new Map()]));
  return {
    all: async (s) => [...data[s].values()],
    get: async (s, k) => data[s].get(k),
    put: async (s, v) => [v].flat().forEach((x) => data[s].set(x.id ?? x.key, x)),
    remove: async (s, k) => [k].flat().forEach((x) => data[s].delete(x)),
    close() {},
  };
}

// Deletes a device's copy for good (on logout). Waits until it's gone, or gives up quietly
// if another tab still holds it open (it goes once that tab closes).
export function deleteLocal(name) {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

// A copy without Vue's proxies, fit for IndexedDB
export const plain = (value) => JSON.parse(JSON.stringify(value));
