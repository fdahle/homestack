import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Isolated DB so importing scanner.js -> db.js doesn't touch ./data
const dataDir = mkdtempSync(join(tmpdir(), 'backlog-scanner-'));
process.env.DATA_DIR = dataDir;
const store = await import('./db.js');
const { canAutoScan, dueForScan } = await import('./scanner.js');

after(() => {
  store.db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('canAutoScan skips unconfigured archive blogs and allows configured ones', () => {
  assert.equal(canAutoScan({ id: 1, strategy: 'archive', config: {} }), false);
  assert.equal(canAutoScan({ id: 2, strategy: 'archive', config: { archiveUrl: 'https://example.com/archive' } }), false);
  assert.equal(canAutoScan({ id: 3, strategy: 'archive', config: { archiveUrl: 'https://example.com/archive', linkSelector: '   ' } }), false);
  assert.equal(canAutoScan({ id: 4, strategy: 'archive', config: { archiveUrl: 'https://example.com/archive', linkSelector: 'article h2 a' } }), true);
});

test('canAutoScan checks required config for feed, wordpress, substack, and allows sitemap', () => {
  assert.equal(canAutoScan({ id: 1, strategy: 'feed', config: {} }), false);
  assert.equal(canAutoScan({ id: 2, strategy: 'feed', config: { feedUrl: 'https://example.com/feed' } }), true);
  assert.equal(canAutoScan({ id: 3, strategy: 'wordpress', config: {} }), false);
  assert.equal(canAutoScan({ id: 4, strategy: 'wordpress', config: { apiUrl: 'https://example.com/wp-json/wp/v2/posts' } }), true);
  assert.equal(canAutoScan({ id: 5, strategy: 'substack', config: {} }), false);
  assert.equal(canAutoScan({ id: 6, strategy: 'substack', config: { apiUrl: 'https://example.com/api/v1/archive' } }), true);
  assert.equal(canAutoScan({ id: 7, strategy: 'sitemap', config: {} }), true);
});

test('dueForScan excludes unconfigured archive blogs and recently scanned blogs', () => {
  const now = Date.parse('2026-06-01T12:00:00Z');
  const blogs = [
    { id: 1, strategy: 'archive', config: { archiveUrl: 'https://a.example.com' }, last_scan_at: null },
    { id: 2, strategy: 'archive', config: { archiveUrl: 'https://b.example.com', linkSelector: 'h2 a' }, last_scan_at: null },
    { id: 3, strategy: 'feed', config: { feedUrl: 'https://c.example.com/feed' }, last_scan_at: '2026-06-01T10:00:00Z' },
    { id: 4, strategy: 'feed', config: { feedUrl: 'https://d.example.com/feed' }, last_scan_at: '2026-05-31T20:00:00Z' },
    { id: 5, strategy: 'sitemap', config: {}, last_scan_at: null },
  ];
  assert.deepEqual(dueForScan(blogs, now, 12).map((b) => b.id), [2, 4, 5]);
});
