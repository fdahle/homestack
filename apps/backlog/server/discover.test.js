import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import { checkBlogSettings, decodeEntities, editedBlogSettings, patternTooComplex, postLength, postSitemaps, urlFilter, wpPostsUrl } from './discover.js';

test('URL patterns that could backtrack for ages are refused', () => {
  for (const p of ['(a+)+$', '(a|ab)*x', '(\\w+\\s?)+$', '((a)+)+', '.*a.*x', '\\d+/\\d+', 'a?a?a?a?a?aaaaa', '(.)\\1', '(a{1,3}){2}']) {
    assert.equal(patternTooComplex(p), true, p);
    assert.throws(() => checkBlogSettings({ url: 'https://example.com', strategy: 'feed', config: { exclude: p } }), { code: 'bad_exclude' });
  }
  for (const p of ['/\\d{4}/\\d{2}/', '/(tag|category|page)/', '^https?://(www\\.)?example\\.com/blog/.+', '/amp/?$', '[(]+', '\\(a+\\)']) {
    assert.equal(patternTooComplex(p), false, p);
  }
});

test('what is allowed stays fast on long URLs, and overlong ones are not tested', () => {
  const long = `https://example.com/${'a/'.repeat(1000)}`;
  for (const p of ['a?a?a?a?[a/]+x', '[a/]{0,3}[a/]{0,3}[a/]+x', '(?:ab|a).*x']) {
    const started = performance.now();
    urlFilter({ include: p })(long);
    assert.ok(performance.now() - started < 500, p);
  }
  assert.equal(urlFilter({ include: 'a' })(`https://example.com/${'a'.repeat(3000)}`), false);
});

test('a pattern saved before these checks fails the scan with a clear message', () => {
  assert.throws(() => urlFilter({ include: '(a+)+' }), /too complex/);
});

test('editing a blog keeps what the request leaves out and refuses unknown strategies', () => {
  const blog = { name: 'Blog', url: 'https://example.com', strategy: 'archive', config: { linkSelector: 'h2 a', exclude: '/tag/' } };
  assert.deepEqual(editedBlogSettings(blog, { name: 'Neu' }).config, blog.config);
  assert.equal(editedBlogSettings(blog, { name: 'Neu' }).strategy, 'archive');
  assert.deepEqual(editedBlogSettings(blog, { config: {} }).config, {});
  assert.throws(() => editedBlogSettings(blog, { strategy: 'magic' }), { code: 'bad_strategy' });
});

test('odd addresses from a site are skipped instead of failing everything', () => {
  assert.equal(wpPostsUrl('/wp-json/', 'https://example.com/post'), 'https://example.com/wp-json/wp/v2/posts');
  assert.equal(wpPostsUrl('https://example.com/wp-json', 'https://example.com/'), 'https://example.com/wp-json/wp/v2/posts');
  assert.equal(wpPostsUrl('javascript:alert(1)', 'https://example.com/'), null);
  assert.equal(wpPostsUrl(undefined, 'https://example.com/'), null);
  assert.deepEqual(postSitemaps(['not a url', 'https://example.com/post-sitemap.xml', 'https://example.com/tag-sitemap.xml']), ['https://example.com/post-sitemap.xml']);
  assert.deepEqual(postSitemaps(['::', 'https://example.com/tag-sitemap.xml']), ['https://example.com/tag-sitemap.xml']);
});

test('titles keep their text after a </p> or a block tag', () => {
  assert.equal(decodeEntities('Fish &amp; chips </p> and <div>more</div>'), 'Fish & chips  and more');
  assert.equal(decodeEntities(undefined), '');
});

test('a post: its length in words and a preview, from its description or its first real paragraph', () => {
  const body = 'Wort '.repeat(500);
  const page = (head) => cheerio.load(`<html><head>${head}</head><body><nav>Menü Start Über</nav><article><p>Kurz.</p><p>Der erste richtige Absatz erzählt, worum es in diesem Beitrag eigentlich geht.</p><p>${body}</p></article></body></html>`);
  let $ = page('');
  let out = postLength($, $('article'));
  assert.equal(out.words, 1 + 12 + 500);
  assert.equal(out.excerpt, 'Der erste richtige Absatz erzählt, worum es in diesem Beitrag eigentlich geht.');

  $ = page('');
  out = postLength($, $('article'), 'Eine Beschreibung, die die Seite selbst mitbringt.');
  assert.equal(out.excerpt, 'Eine Beschreibung, die die Seite selbst mitbringt.');

  $ = cheerio.load(`<article><p>${'lang '.repeat(100)}</p></article>`);
  out = postLength($, $('article'));
  assert.ok(out.excerpt.length <= 242 && out.excerpt.endsWith(' …'));

  $ = cheerio.load('<article></article>');
  assert.deepEqual(postLength($, $('article')), { words: 0, excerpt: null });
});
