import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportOpml, parseOpml } from './opml.js';

test('exportOpml emits standard OPML 2.0 XML for blogs with feed URLs and escapes XML characters', () => {
  const xml = exportOpml([
    { name: 'R&D <Blog> "One"', url: 'https://one.example.com', config: { feedUrl: 'https://one.example.com/feed.xml?a=1&b=2' } },
    { name: 'No Feed', url: 'https://nofeed.example.com', config: {} },
    { name: 'Bad Feed', url: 'https://bad.example.com', config: { feedUrl: 'javascript:alert(1)' } },
    { name: 'Substack', url: 'https://sub.example.com', config: { feedUrl: 'https://sub.example.com/feed' } },
  ], { created: new Date('2026-06-01T12:00:00Z') });

  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<opml version="2\.0">/);
  assert.match(xml, /<title>Backlog<\/title>/);
  assert.match(xml, /R&amp;D &lt;Blog&gt; &quot;One&quot;/);
  assert.match(xml, /xmlUrl="https:\/\/one\.example\.com\/feed\.xml\?a=1&amp;b=2"/);
  assert.doesNotMatch(xml, /No Feed/);
  assert.doesNotMatch(xml, /javascript:/);

  const parsed = parseOpml(xml);
  assert.deepEqual(parsed, [
    { name: 'R&D <Blog> "One"', url: 'https://one.example.com', feedUrl: 'https://one.example.com/feed.xml?a=1&b=2' },
    { name: 'Substack', url: 'https://sub.example.com', feedUrl: 'https://sub.example.com/feed' },
  ]);
});

test('parseOpml handles nested folders, case-insensitive attributes, fallbacks, and deduplicates by feed URL', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <opml version="2.0">
    <body>
      <outline text="Tech">
        <outline type="rss" text="Alpha Text" title="Alpha Title" xmlUrl="https://www.alpha.example.com/rss/" htmlUrl="https://alpha.example.com" />
        <outline type="rss" text="Alpha Duplicate" xmlurl="http://alpha.example.com/rss" />
        <outline type="rss" text="Fallback Origin" xmlUrl="https://beta.example.com/feed.xml" />
        <outline type="rss" xmlUrl="https://gamma.example.com/atom.xml" />
        <outline type="rss" text="Invalid" xmlUrl="ftp://example.com/feed" />
      </outline>
    </body>
  </opml>`;

  assert.deepEqual(parseOpml(xml), [
    { name: 'Alpha Title', url: 'https://alpha.example.com', feedUrl: 'https://www.alpha.example.com/rss/' },
    { name: 'Fallback Origin', url: 'https://beta.example.com', feedUrl: 'https://beta.example.com/feed.xml' },
    { name: 'gamma.example.com', url: 'https://gamma.example.com', feedUrl: 'https://gamma.example.com/atom.xml' },
  ]);
});

test('parseOpml rejects empty or non-OPML input with bad_opml', () => {
  for (const input of ['', '   ', null, '<html><body>hello</body></html>', 'not xml at all']) {
    assert.throws(() => parseOpml(input), (err) => err.code === 'bad_opml');
  }
});
