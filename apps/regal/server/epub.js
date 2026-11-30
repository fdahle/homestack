// Reading an EPUB: its chapters in reading order, as plain paragraphs. For the Lesehilfe.
// An EPUB is a zip file with XHTML pages, a package file (the .opf) that lists them in reading
// order, and a table of contents. Node can inflate but not unzip, so the zip part is here too.
// Nothing in here touches a database, so it can be tested on its own.

import { inflateRawSync } from 'node:zlib';
import { posix } from 'node:path';

export class EpubError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

// --- zip ---

const MAX_ENTRY = 64 * 1024 * 1024; // a single page or image beyond this is not a book

// buffer → Map name → () => Buffer (unpacked when asked for)
export function readZip(buffer) {
  const minEnd = Math.max(0, buffer.length - 22 - 0xffff);
  let end = -1;
  for (let i = buffer.length - 22; i >= minEnd; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new EpubError('epub_unreadable', 'Not a zip file');
  const count = buffer.readUInt16LE(end + 10);
  let p = buffer.readUInt32LE(end + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== 0x02014b50) throw new EpubError('epub_unreadable', 'Broken zip directory');
    const flags = buffer.readUInt16LE(p + 8);
    const method = buffer.readUInt16LE(p + 10);
    const size = buffer.readUInt32LE(p + 20);
    const nameLength = buffer.readUInt16LE(p + 28);
    const extraLength = buffer.readUInt16LE(p + 30);
    const commentLength = buffer.readUInt16LE(p + 32);
    const local = buffer.readUInt32LE(p + 42);
    const name = buffer.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLength);
    p += 46 + nameLength + extraLength + commentLength;
    if (flags & 1 || name.endsWith('/')) continue; // encrypted (DRM) or a folder
    entries.set(name, () => {
      const broken = () => new EpubError('epub_unreadable', `Broken zip entry ${name}`);
      // Offsets and sizes come from the file: checked before anything is read there
      if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) throw broken();
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      if (start + size > buffer.length) throw broken();
      const data = buffer.subarray(start, start + size);
      if (method === 0) return data;
      if (method === 8) {
        try {
          return inflateRawSync(data, { maxOutputLength: MAX_ENTRY });
        } catch {
          throw broken(); // not deflate after all, or more than MAX_ENTRY unpacked
        }
      }
      throw new EpubError('epub_unreadable', `Unknown compression in ${name}`);
    });
  }
  return entries;
}

// --- XML and XHTML, the little an EPUB needs ---
//
// The patterns let a tag, comment or element that is never closed end with the text ("(?:>|$)"),
// so a broken page is read in one pass instead of once more for every unclosed "<".

const ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", shy: '', zwnj: '', zwj: '',
  mdash: '—', ndash: '–', hellip: '…', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›',
  bdquo: '„', ldquo: '“', rdquo: '”', sbquo: '‚', lsquo: '‘', rsquo: '’', middot: '·', bull: '•',
  thinsp: ' ', ensp: ' ', emsp: ' ', copy: '©', reg: '®', trade: '™', deg: '°', times: '×', szlig: 'ß',
  auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç',
};

function codePoint(match, n) {
  try {
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
  } catch {
    return match;
  }
}

export function decodeEntities(s) {
  return s
    .replace(/&#(\d{1,7});/g, (m, n) => codePoint(m, Number(n)))
    .replace(/&#x([0-9a-f]{1,6});/gi, (m, n) => codePoint(m, parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name] ?? m);
}

const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? decodeEntities(m[2] ?? m[3]) : null;
};

// Every opening tag named name (with or without a namespace prefix) → [{ tag, index }]
function tags(xml, name) {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*(?:>|$)`, 'gi');
  return [...xml.matchAll(re)].map((m) => ({ tag: m[0], index: m.index }));
}

const plain = (s) => decodeEntities(String(s || '').replace(/<[^>]*(?:>|$)/g, ' ')).replace(/\s+/g, ' ').trim();

const BLOCK = 'p|div|h[1-6]|li|blockquote|section|article|aside|header|footer|tr|dt|dd|pre|figcaption|table|ul|ol|hr';

// A page of the book → its paragraphs, as plain text
export function pageParagraphs(html) {
  const open = /<body\b[^>]*(?:>|$)/i.exec(html);
  let body = html;
  if (open) {
    body = html.slice(open.index + open[0].length);
    const end = body.search(/<\/body>/i);
    if (end >= 0) body = body.slice(0, end);
  }
  const text = body
    .replace(/<(script|style|svg|math|head)\b[\s\S]*?(?:<\/\1>|$)/gi, ' ')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(rt|rp)\b[\s\S]*?(?:<\/\1>|$)/gi, '') // ruby annotations
    .replace(/<br\b[^>]*(?:>|$)/gi, '\n')
    .replace(new RegExp(`</?(?:${BLOCK})\\b[^>]*(?:>|$)`, 'gi'), '\n\n')
    .replace(/<[^>]*(?:>|$)/g, '');
  return decodeEntities(text)
    .split(/\n\s*\n/)
    .map((p) => p.replace(/[ \t\r\f\v ]+/g, ' ').replace(/ *\n */g, ' ').trim())
    .filter((p) => p && /[\p{L}\p{N}]/u.test(p));
}

// The first h1 to h3 that is closed somewhere after it
function firstHeading(html) {
  const open = /<h[1-3]\b[^>]*(?:>|$)/i.exec(html);
  if (!open) return null;
  const rest = html.slice(open.index + open[0].length);
  const end = rest.search(/<\/h[1-3]>/i);
  return end < 0 ? null : plain(rest.slice(0, end)) || null;
}

export const countWords = (s) => (String(s).match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;

// --- the package ---

// A path inside the zip, relative to the file that names it ('../Text/ch1.xhtml#x' from 'OEBPS/nav.xhtml')
function resolveHref(base, href) {
  let path = String(href || '').split('#')[0];
  try {
    path = decodeURIComponent(path);
  } catch { /* keep it as written */ }
  return posix.normalize(posix.join(posix.dirname(base), path)).replace(/^(\.\/)+/, '');
}
const fragmentOf = (href) => {
  const f = String(href || '').split('#')[1];
  if (!f) return null;
  try {
    return decodeURIComponent(f);
  } catch {
    return f;
  }
};

// The table of contents, flattened: [{ title, file, fragment }] in its order
function tableOfContents(read, opfPath, manifest, spineToc) {
  const nav = [...manifest.values()].find((m) => /(^|\s)nav(\s|$)/.test(m.properties || ''));
  if (nav) {
    const html = read(nav.path);
    if (html) {
      const tocNav = tags(html, 'nav').find((n) => /toc/i.test(attr(n.tag, 'epub:type') || attr(n.tag, 'role') || ''))
        || tags(html, 'nav')[0];
      if (tocNav) {
        const end = html.indexOf('</nav>', tocNav.index);
        const part = html.slice(tocNav.index, end < 0 ? undefined : end);
        const out = [...part.matchAll(/<a\b([^>]*)(?:>|$)([\s\S]*?)(?:<\/a>|$)/gi)]
          .map((m) => ({ title: plain(m[2]), href: attr(`<a ${m[1]}>`, 'href') }))
          .filter((e) => e.href && e.title)
          .map((e) => ({ title: e.title, file: resolveHref(nav.path, e.href), fragment: fragmentOf(e.href) }));
        if (out.length) return out;
      }
    }
  }
  const ncx = (spineToc && manifest.get(spineToc)) || [...manifest.values()].find((m) => m.type === 'application/x-dtbncx+xml');
  const xml = ncx && read(ncx.path);
  if (!xml) return [];
  const out = [];
  // navPoints nest; reading the labels and sources in document order keeps the book's order.
  // Tag by tag: a label, then the first content tag after it is its source.
  let labelAt = -1;
  let title = '';
  for (const m of xml.matchAll(/<(\/?)(?:\w+:)?(navLabel|content)\b[^>]*(?:>|$)/gi)) {
    if (m[2].toLowerCase() === 'navlabel') {
      if (!m[1]) labelAt = m.index + m[0].length;
      else if (labelAt >= 0) {
        title = plain(xml.slice(labelAt, m.index));
        labelAt = -1;
      }
    } else if (!m[1] && title) {
      const src = attr(m[0], 'src');
      if (src) out.push({ title, file: resolveHref(ncx.path, src), fragment: fragmentOf(src) });
      title = '';
    }
  }
  return out;
}

// Where an element with this id starts in the page (the '<' of its tag), or -1
function idPosition(html, id) {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`\\sid\\s*=\\s*["']${escaped}["']`).exec(html);
  return m ? html.lastIndexOf('<', m.index) : -1;
}

// Pieces shorter than this are a cover, title page, dedication or a part's title page
const MIN_CHAPTER_WORDS = 150;

// buffer → { title, language, chapters: [{ title, paragraphs }] }
export function parseEpub(buffer) {
  const zip = readZip(buffer);
  const decoded = (path) => {
    try {
      return decodeURI(path);
    } catch {
      return path; // a stray "%": as written
    }
  };
  const read = (path) => {
    const get = zip.get(path) || zip.get(decoded(path));
    return get ? get().toString('utf8').replace(/^﻿/, '') : null;
  };
  const container = read('META-INF/container.xml');
  const opfPath = container && attr(tags(container, 'rootfile')[0]?.tag || '', 'full-path');
  const opf = opfPath && read(opfPath);
  if (!opf) throw new EpubError('epub_unreadable', 'No package file');

  const manifest = new Map();
  for (const { tag } of tags(opf, 'item')) {
    const id = attr(tag, 'id');
    const href = attr(tag, 'href');
    if (id && href) manifest.set(id, { path: resolveHref(opfPath, href), type: attr(tag, 'media-type') || '', properties: attr(tag, 'properties') || '' });
  }
  const spineTag = tags(opf, 'spine')[0]?.tag || '';
  const spine = tags(opf, 'itemref')
    .filter(({ tag }) => attr(tag, 'linear') !== 'no')
    .map(({ tag }) => manifest.get(attr(tag, 'idref')))
    .filter((m) => m && /html/i.test(m.type) && !/(^|\s)nav(\s|$)/.test(m.properties));
  if (!spine.length) throw new EpubError('epub_unreadable', 'Empty spine');

  const toc = tableOfContents(read, opfPath, manifest, attr(spineTag, 'toc'));
  const tocByFile = new Map();
  for (const e of toc) {
    if (!tocByFile.has(e.file)) tocByFile.set(e.file, []);
    tocByFile.get(e.file).push(e);
  }

  // The book as pieces, each starting where the table of contents starts something
  const pieces = []; // { title|null, paragraphs, starts: whether the table of contents starts a chapter here }
  for (const item of spine) {
    const html = read(item.path);
    if (html == null) continue;
    const entries = tocByFile.get(item.path) || [];
    if (!entries.length) {
      pieces.push({ title: toc.length ? null : firstHeading(html), paragraphs: pageParagraphs(html), starts: !toc.length });
      continue;
    }
    // Several entries in one page: cut it where their anchors are
    const cuts = entries
      .map((e) => ({ title: e.title, at: e.fragment ? idPosition(html, e.fragment) : 0 }))
      .filter((c) => c.at >= 0)
      .sort((a, b) => a.at - b.at);
    if (!cuts.length || cuts[0].at > 0) {
      const head = html.slice(0, cuts[0]?.at ?? html.length);
      if (cuts.length) pieces.push({ title: null, paragraphs: pageParagraphs(head), starts: false });
      else {
        pieces.push({ title: entries[0].title, paragraphs: pageParagraphs(html), starts: true });
        continue;
      }
    }
    cuts.forEach((c, i) => {
      if (i > 0 && c.at === cuts[i - 1].at) return;
      const next = cuts.slice(i + 1).find((n) => n.at > c.at);
      pieces.push({ title: c.title, paragraphs: pageParagraphs(html.slice(c.at, next?.at)), starts: true });
    });
  }

  // Pieces the table of contents doesn't start continue the chapter before them
  let chapters = [];
  for (const p of pieces) {
    if (p.starts || !chapters.length) chapters.push({ title: p.title, paragraphs: [...p.paragraphs] });
    else chapters.at(-1).paragraphs.push(...p.paragraphs);
  }
  chapters = chapters.filter((c) => c.paragraphs.length);

  // Short pieces: dropped before the first real chapter (cover, title page, copyright, dedication),
  // after it joined to the next chapter (a part's title page) or, at the end, to the one before
  const words = (c) => countWords(c.paragraphs.join(' '));
  const firstReal = chapters.findIndex((c) => words(c) >= MIN_CHAPTER_WORDS);
  if (firstReal < 0) {
    chapters = chapters.length ? [{ title: null, paragraphs: chapters.flatMap((c) => c.paragraphs) }] : [];
  } else {
    const kept = [];
    let carry = null;
    for (const c of chapters.slice(firstReal)) {
      if (words(c) < MIN_CHAPTER_WORDS) {
        carry = carry ? { title: carry.title, paragraphs: [...carry.paragraphs, ...c.paragraphs] } : c;
        continue;
      }
      if (carry) {
        kept.push({ title: c.title || carry.title, paragraphs: [...carry.paragraphs, ...c.paragraphs] });
        carry = null;
      } else kept.push(c);
    }
    if (carry && kept.length) kept.at(-1).paragraphs.push(...carry.paragraphs);
    chapters = kept;
  }
  if (!chapters.length) throw new EpubError('epub_empty', 'No text found');

  const title = plain(/<dc:title\b[^>]*(?:>|$)([\s\S]*?)(?:<\/dc:title>|$)/i.exec(opf)?.[1]) || null;
  const language = plain(/<dc:language\b[^>]*(?:>|$)([\s\S]*?)(?:<\/dc:language>|$)/i.exec(opf)?.[1]) || null;
  return { title, language, chapters: chapters.map((c, i) => ({ title: c.title || null, paragraphs: c.paragraphs, index: i })) };
}
