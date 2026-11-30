import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchImage } from './tmdb.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);

test('an image is read, following a redirect on TMDB\'s own hosts', async () => {
  const asked = [];
  const fetch = async (url, init) => {
    asked.push([url, init.redirect]);
    if (asked.length === 1) return new Response(null, { status: 302, headers: { location: 'https://cdn.image.tmdb.org/t/p/w500/a.jpg' } });
    return new Response(JPEG);
  };
  const image = await fetchImage('/a.jpg', 'w500', { fetch });
  assert.equal(image.type, 'image/jpeg');
  assert.deepEqual(asked, [['https://image.tmdb.org/t/p/w500/a.jpg', 'manual'], ['https://cdn.image.tmdb.org/t/p/w500/a.jpg', 'manual']]);
});

test('a redirect elsewhere is not followed', async () => {
  const fetch = async () => new Response(null, { status: 301, headers: { location: 'http://192.168.1.1/x.jpg' } });
  await assert.rejects(fetchImage('/a.jpg', 'w500', { fetch }), { code: 'tmdb_failed' });
});

test('an image over the size cap is refused, by its header or while reading', async () => {
  const big = async () => new Response('x', { headers: { 'content-length': String(11 * 1024 * 1024) } });
  await assert.rejects(fetchImage('/a.jpg', 'w500', { fetch: big }), /too large/);
  // No length given: the bytes are counted
  const chunk = new Uint8Array(1024 * 1024);
  const stream = async () => new Response(new ReadableStream({
    pull(c) {
      c.enqueue(chunk);
    },
  }));
  await assert.rejects(fetchImage('/a.jpg', 'w500', { fetch: stream }), /too large/);
});
