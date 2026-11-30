import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchImage } from './igdb.js';

test('a cover is read, following a redirect on IGDB\'s own hosts', async () => {
  const asked = [];
  const fetch = async (url, init) => {
    asked.push([url, init.redirect]);
    if (asked.length === 1) return new Response(null, { status: 302, headers: { location: '/igdb/image/upload/t_cover_big_2x/b.jpg' } });
    return new Response('jpeg');
  };
  const buffer = await fetchImage('abc', 'cover_big_2x', { fetch });
  assert.equal(buffer.toString(), 'jpeg');
  assert.deepEqual(asked, [
    ['https://images.igdb.com/igdb/image/upload/t_cover_big_2x/abc.jpg', 'manual'],
    ['https://images.igdb.com/igdb/image/upload/t_cover_big_2x/b.jpg', 'manual'],
  ]);
});

test('a redirect elsewhere is not followed', async () => {
  const fetch = async () => new Response(null, { status: 301, headers: { location: 'https://example.org/x.jpg' } });
  await assert.rejects(fetchImage('abc', 'cover_big_2x', { fetch }), { code: 'igdb_failed' });
});

test('a cover over the size cap is refused, by its header or while reading', async () => {
  const big = async () => new Response('x', { headers: { 'content-length': String(11 * 1024 * 1024) } });
  await assert.rejects(fetchImage('abc', 'cover_big_2x', { fetch: big }), /too large/);
  const chunk = new Uint8Array(1024 * 1024);
  const stream = async () => new Response(new ReadableStream({
    pull(c) {
      c.enqueue(chunk);
    },
  }));
  await assert.rejects(fetchImage('abc', 'cover_big_2x', { fetch: stream }), /too large/);
});
