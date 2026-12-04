import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHARE_CACHE, takeSharedFiles } from './share.js';

// A cache like the browser's, as far as takeSharedFiles uses it
function fakeCaches(entries) {
  const map = new Map(entries.map(([path, response]) => [`https://notes.example${path}`, response]));
  const opened = [];
  return {
    opened,
    map,
    open: async (name) => {
      opened.push(name);
      return {
        keys: async () => [...map.keys()].map((url) => new Request(url)),
        match: async (request) => map.get(request.url),
        delete: async (request) => map.delete(request.url),
      };
    },
  };
}

test('shared files come out in their order, with name and type, and only once', async () => {
  const caches = fakeCaches([
    ['/shared/1', new Response('pdf', { headers: { 'Content-Type': 'application/pdf', 'X-Name': encodeURIComponent('Rechnung März.pdf') } })],
    ['/shared/0', new Response('jpg', { headers: { 'Content-Type': 'image/jpeg', 'X-Name': '' } })],
  ]);
  const files = await takeSharedFiles(caches);
  assert.deepEqual(caches.opened, [SHARE_CACHE]);
  assert.deepEqual(files.map((f) => [f.name, f.type]), [['Datei 1', 'image/jpeg'], ['Rechnung März.pdf', 'application/pdf']]);
  assert.equal(await files[1].text(), 'pdf');
  assert.equal(caches.map.size, 0);
  assert.deepEqual(await takeSharedFiles(caches), []);
});

test('no caches (an old browser, the tests): nothing', async () => {
  assert.deepEqual(await takeSharedFiles(null), []);
});
