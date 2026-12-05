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

test('restoreAll replaces the library atomically and validates backup files', () => {
  assert.throws(() => store.restoreAll({ app: 'todo', blogs: [] }), (err) => err.code === 'not_a_backup');
  assert.throws(() => store.restoreAll(backup('nope')), (err) => err.code === 'bad_backup');

  const beforeCount = store.listBlogs().length;
  assert.throws(() => store.restoreAll(backup([
    { name: 'Good', url: 'https://good.example.com', strategy: 'feed', config: {} },
    { name: 'Broken', url: 'ftp://bad.example.com', strategy: 'feed', config: {} },
  ])), (err) => err.code === 'bad_backup' && /blogs 2/.test(err.detail));
  assert.equal(store.listBlogs().length, beforeCount);

  const exported = store.exportAll();
  assert.equal(exported.app, 'backlog');

  // Add an extra blog, then restore the earlier snapshot: the extra blog must be gone
  const extraId = store.createBlog({ name: 'Temp', url: 'https://temp.example.com', strategy: 'sitemap', config: {} });
  assert.equal(store.listBlogs().length, beforeCount + 1);

  const res = store.restoreAll(exported);
  assert.equal(res.blogs, exported.blogs.length);
  assert.equal(store.getBlog(extraId), undefined);
  assert.equal(store.listBlogs().length, exported.blogs.length);
});

test('ignored articles can be listed, counted on the blog, and restored via setArticleFlags', () => {
  const blogId = store.createBlog({ name: 'IgnoreTest', url: 'https://ignore.example.com', strategy: 'sitemap', config: {} });
  store.upsertArticles(blogId, [
    { url: 'https://ignore.example.com/1', title: 'Visible Post', published: '2026-01-01T00:00:00.000Z' },
    { url: 'https://ignore.example.com/2', title: 'Hidden Post', published: '2026-01-02T00:00:00.000Z' },
  ]);
  const [, second] = store.listArticles(blogId, { show: 'all' });
  store.setArticleFlags(second.id, { ignored: true });

  assert.equal(store.getBlog(blogId).ignored_count, 1);
  assert.equal(store.getBlog(blogId).total, 1);
  assert.deepEqual(store.listArticles(blogId, { show: 'ignored' }).map((a) => a.id), [second.id]);
  assert.deepEqual(store.listIgnoredArticles(blogId).map((a) => a.title), ['Hidden Post']);
  assert.ok(store.listIgnoredArticles().some((a) => a.id === second.id));

  // Un-hide
  store.setArticleFlags(second.id, { ignored: false });
  assert.equal(store.getBlog(blogId).ignored_count, 0);
  assert.equal(store.getBlog(blogId).total, 2);
  assert.deepEqual(store.listArticles(blogId, { show: 'ignored' }), []);
});

test('markAllNewRead marks only post-backfill unread posts and returns changed ids for undo', () => {
  const blogId = store.createBlog({ name: 'FreshTest', url: 'https://fresh.example.com', strategy: 'feed', config: { feedUrl: 'https://fresh.example.com/feed' } });
  store.db.prepare("UPDATE blogs SET backfilled_at = '2026-05-01T00:00:00.000Z' WHERE id = ?").run(blogId);
  const insert = store.db.prepare(`INSERT INTO articles (blog_id, url, norm_url, title, published, discovered_at, read_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const oldId = Number(insert.run(blogId, 'https://fresh.example.com/old', 'fresh.example.com/old', 'Old Backlog', '2026-01-01', '2026-04-01T00:00:00.000Z', null).lastInsertRowid);
  const new1 = Number(insert.run(blogId, 'https://fresh.example.com/n1', 'fresh.example.com/n1', 'New 1', '2026-05-02', '2026-05-02T00:00:00.000Z', null).lastInsertRowid);
  const new2 = Number(insert.run(blogId, 'https://fresh.example.com/n2', 'fresh.example.com/n2', 'New 2', '2026-05-03', '2026-05-03T00:00:00.000Z', null).lastInsertRowid);

  const ids = store.markAllNewRead();
  assert.deepEqual(ids.sort((a, b) => a - b), [new1, new2]);
  assert.equal(store.getArticle(oldId).read_at, null);
  assert.ok(store.getArticle(new1).read_at);
  assert.ok(store.getArticle(new2).read_at);
  assert.equal(store.newArticles().length, 0);

  // Undo restores unread state
  store.setReadMany(ids, false);
  assert.equal(store.newArticles().length, 2);
});

test('searchAll detailed mode returns structured fields with accent/umlaut folding while default mode stays compact', () => {
  const blogId = store.createBlog({ name: 'Bücher & Straßen', url: 'https://buecher.example.com', strategy: 'sitemap', config: {} });
  store.upsertArticles(blogId, [
    { url: 'https://buecher.example.com/cafe', title: 'Café im Überfluss', published: '2026-03-01T00:00:00.000Z' },
  ]);

  const compact = store.searchAll('buecher');
  assert.equal(compact.hits.length, 0); // 'buecher' doesn't match 'bucher', check 'bucher'
  const compactFold = store.searchAll('bucher');
  assert.equal(compactFold.hits.length, 1);
  assert.equal('kind' in compactFold.hits[0], false);

  const detailed = store.searchAll('cafe', 10, { detailed: true });
  assert.equal(detailed.hits.length, 1);
  assert.equal(detailed.hits[0].kind, 'post');
  assert.equal(detailed.hits[0].blog_id, blogId);
  assert.equal(detailed.hits[0].blog_name, 'Bücher & Straßen');
  assert.equal(detailed.hits[0].read, false);
  assert.equal(detailed.hits[0].url, 'https://buecher.example.com/cafe');

  const strasse = store.searchAll('strasse', 10, { detailed: true });
  assert.equal(strasse.hits[0].kind, 'blog');
  assert.equal(strasse.hits[0].blog_id, blogId);
  assert.equal(strasse.hits[0].unread, 1);
});

test('blog tags: cleaned, kept in the export, and back after a restore or merge', () => {
  assert.deepEqual(store.cleanTags(' Tech , friends,tech,, Lange   Reads '), ['Tech', 'friends', 'Lange Reads']);
  assert.deepEqual(store.cleanTags(['A', 3, null, 'a', 'B']), ['A', 'B']);
  assert.equal(store.cleanTags(Array.from({ length: 20 }, (_, i) => `t${i}`)).length, 10);

  const blogId = store.createBlog({ name: 'Tagged', url: 'https://tagged.example.com', strategy: 'sitemap', config: {} });
  store.setBlogTags(blogId, 'Tech, Friends');
  assert.deepEqual(store.getBlog(blogId).tags, ['Tech', 'Friends']);

  const exported = store.exportAll();
  assert.deepEqual(exported.blogs.find((b) => b.url === 'https://tagged.example.com').tags, ['Tech', 'Friends']);

  store.setBlogTags(blogId, []);
  store.importAll(exported);
  assert.deepEqual(store.getBlog(blogId).tags, ['Tech', 'Friends']);

  store.restoreAll(exported);
  const restored = store.listBlogs().find((b) => b.url === 'https://tagged.example.com');
  assert.deepEqual(restored.tags, ['Tech', 'Friends']);
});

test('a visited post keeps its length and preview; one that could not be read is not visited again', () => {
  const blogId = store.createBlog({ name: 'Long', url: 'https://long.example.com', strategy: 'sitemap', config: {} });
  store.upsertArticles(blogId, [
    { url: 'https://long.example.com/a', title: 'A', published: '2026-01-01T00:00:00.000Z' },
    { url: 'https://long.example.com/b', title: 'B', published: '2026-01-02T00:00:00.000Z' },
  ]);
  const [a, b] = store.listArticles(blogId, { show: 'all' });
  const due = () => store.articlesToHarvest(1000, { links: false }).map((x) => x.id);
  assert.ok(due().includes(a.id) && due().includes(b.id));

  store.saveHarvest(a.id, { words: 1200, excerpt: 'Worum es geht.' }, { enrich: false });
  store.saveHarvest(b.id, {}, { enrich: false });
  assert.equal(store.getArticle(a.id).words, 1200);
  assert.equal(store.getArticle(a.id).excerpt, 'Worum es geht.');
  assert.equal(store.getArticle(b.id).words, 0);
  assert.ok(!due().includes(a.id) && !due().includes(b.id));
});

test('a blog says when you last read in it, for sorting on Home', () => {
  const blogId = store.createBlog({ name: 'Recent', url: 'https://recent.example.com', strategy: 'sitemap', config: {} });
  store.upsertArticles(blogId, [{ url: 'https://recent.example.com/1', title: 'One', published: '2026-01-01T00:00:00.000Z' }]);
  assert.equal(store.getBlog(blogId).last_read_at, null);
  store.setArticleFlags(store.listArticles(blogId)[0].id, { read: true });
  assert.ok(store.getBlog(blogId).last_read_at);
});
