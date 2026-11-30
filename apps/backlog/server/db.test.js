import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A database of its own, set before db.js opens one
const dataDir = mkdtempSync(join(tmpdir(), 'backlog-test-'));
process.env.DATA_DIR = dataDir;
const store = await import('./db.js');

after(() => {
  store.db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const backup = (blogs) => ({ app: 'backlog', version: 1, blogs });

test('a backup with odd post fields is cleaned, not half written', () => {
  const result = store.importAll(backup([{
    name: 'Eins',
    url: 'https://one.example.com',
    strategy: 'feed',
    config: {},
    articles: [
      { url: 'https://one.example.com/a', title: 'A', read_at: '2026-01-02T00:00:00.000Z', starred: true },
      { url: 'https://one.example.com/b', title: { html: 'x' }, published: ['bad'], read_at: { $gt: '' } },
      { url: 'javascript:alert(1)', title: 'Nope' },
      null,
      'https://one.example.com/c',
    ],
  }]));
  assert.equal(result.blogsAdded, 1);
  const [blog] = store.listBlogs();
  const articles = store.listArticles(blog.id, { show: 'all' });
  assert.deepEqual(articles.map((a) => a.url), ['https://one.example.com/a', 'https://one.example.com/b']);
  assert.equal(articles[0].read_at, '2026-01-02T00:00:00.000Z');
  assert.equal(articles[0].starred, 1);
  assert.equal(articles[1].title, 'https://one.example.com/b');
  assert.equal(articles[1].read_at, null);
});

test('a backup with one broken blog writes none of them', () => {
  const before = store.listBlogs().length;
  assert.throws(() => store.importAll(backup([
    { name: 'Zwei', url: 'https://two.example.com', strategy: 'feed', config: {} },
    { name: 'Drei', url: 'https://three.example.com', strategy: 'feed', config: { include: '(a+)+' } },
  ])), /Blog 2/);
  assert.equal(store.listBlogs().length, before);
});
