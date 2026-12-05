// OPML 2.0 export and import for blog subscriptions.
// Export emits every tracked blog that has an HTTP(S) feed URL.
// Import reads <outline> elements (flat or nested in folders) and returns
// unique { name, url, feedUrl } entries for HTTP(S) feed URLs.

import * as cheerio from 'cheerio';
import { BadRequest } from './kit/errors.js';
import { hostOf, isHttpUrl, normalizeUrl } from './urls.js';

const MAX_NAME = 200;
const MAX_URL = 2048;

const escapeXml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

export function exportOpml(blogs, { title = 'Backlog', created = new Date() } = {}) {
  const outlines = [];
  for (const blog of blogs) {
    const feedUrl = String(blog?.config?.feedUrl || '').trim();
    if (!feedUrl || !isHttpUrl(feedUrl)) continue;
    const name = String(blog.name || hostOf(blog.url) || hostOf(feedUrl) || feedUrl).trim();
    const attrs = [
      'type="rss"',
      `text="${escapeXml(name)}"`,
      `title="${escapeXml(name)}"`,
      `xmlUrl="${escapeXml(feedUrl)}"`,
    ];
    const htmlUrl = String(blog.url || '').trim();
    if (htmlUrl && isHttpUrl(htmlUrl)) attrs.push(`htmlUrl="${escapeXml(htmlUrl)}"`);
    outlines.push(`    <outline ${attrs.join(' ')} />`);
  }
  const dateStr = created instanceof Date && !Number.isNaN(created.getTime()) ? created.toUTCString() : new Date().toUTCString();
  const body = outlines.length ? `\n${outlines.join('\n')}\n  ` : '';
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeXml(title)}</title>`,
    `    <dateCreated>${escapeXml(dateStr)}</dateCreated>`,
    '  </head>',
    `  <body>${body}</body>`,
    '</opml>',
    '',
  ].join('\n');
}

function attrCI(attribs, name) {
  if (!attribs) return '';
  if (attribs[name] !== undefined) return String(attribs[name]);
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(attribs)) {
    if (k.toLowerCase() === lower) return String(v);
  }
  return '';
}

export function parseOpml(xml) {
  if (typeof xml !== 'string' || !xml.trim()) throw new BadRequest('bad_opml');
  const $ = cheerio.load(xml, { xml: true });
  const hasRoot = $('opml').length > 0 || $('outline').length > 0;
  if (!hasRoot) throw new BadRequest('bad_opml');

  const entries = [];
  const seen = new Set();
  $('outline').each((_, el) => {
    const feedUrl = attrCI(el.attribs, 'xmlUrl').trim();
    if (!feedUrl || feedUrl.length > MAX_URL || !isHttpUrl(feedUrl)) return;
    const normFeed = normalizeUrl(feedUrl);
    if (!normFeed || seen.has(normFeed)) return;
    seen.add(normFeed);

    const rawHtmlUrl = attrCI(el.attribs, 'htmlUrl').trim();
    const url = rawHtmlUrl && rawHtmlUrl.length <= MAX_URL && isHttpUrl(rawHtmlUrl)
      ? rawHtmlUrl
      : new URL(feedUrl).origin;
    const rawName = (attrCI(el.attribs, 'title') || attrCI(el.attribs, 'text') || hostOf(url) || hostOf(feedUrl) || '').trim();
    const name = rawName.slice(0, MAX_NAME) || hostOf(url) || hostOf(feedUrl);
    entries.push({ name, url, feedUrl });
  });
  return entries;
}
