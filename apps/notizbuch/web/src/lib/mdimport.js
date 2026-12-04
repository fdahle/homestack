// Import Markdown files (.md / .markdown) or a previously exported Notizbuch ZIP archive.
// Runs completely on the device using unzip.js (works offline too), then store/notes.js creates
// the notes and uploads any attached files.

import { isZip, readZip } from './unzip.js';

const COLORS = new Set(['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'darkblue', 'purple', 'pink', 'brown', 'grey']);
const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', json: 'application/json',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg',
  mp4: 'video/mp4', webm: 'video/webm',
};

const extension = (path) => (path.match(/\.([^./]+)$/)?.[1] || '').toLowerCase();
const baseName = (path) => path.slice(path.lastIndexOf('/') + 1);
const isJunk = (path) => /(^|\/)(__MACOSX\/|\._|\.DS_Store$)/i.test(path);
const isMarkdown = (path) => /\.(md|markdown)$/i.test(path);

function isoDate(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function unquote(value) {
  const s = value.trim();
  if (s.length >= 2 && s[0] === '"' && s.at(-1) === '"') {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.length >= 2 && s[0] === "'" && s.at(-1) === "'") {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function cleanLabels(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const label = String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!label || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    out.push(label);
  }
  return out.slice(0, 30);
}

function parseListValue(raw) {
  const s = raw.trim();
  if (!s) return [];
  if (s.startsWith('[') && s.endsWith(']')) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return parsed.map((x) => String(x ?? ''));
    } catch {
      return s
        .slice(1, -1)
        .split(',')
        .map((part) => unquote(part))
        .filter(Boolean);
    }
  }
  return s.split(',').map((part) => unquote(part)).filter(Boolean);
}

// Parses optional YAML-like front matter written by server/export.js (and common Markdown tools).
export function parseFrontMatter(raw) {
  const text = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!text.startsWith('---\n')) return { meta: {}, body: text };

  const lines = text.split('\n');
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      end = i;
      break;
    }
  }
  if (end < 0) return { meta: {}, body: text };

  const meta = {};
  let currentListKey = null;
  for (let i = 1; i < end; i++) {
    const line = lines[i];
    const listItem = line.match(/^\s+-\s+(.*)$/);
    if (listItem && currentListKey) {
      if (!Array.isArray(meta[currentListKey])) meta[currentListKey] = [];
      meta[currentListKey].push(unquote(listItem[1]));
      continue;
    }
    currentListKey = null;
    const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (!val && (key === 'labels' || key === 'tags')) {
      meta[key] = [];
      currentListKey = key;
    } else if (key === 'labels' || key === 'tags') {
      meta[key] = parseListValue(val);
    } else if (key === 'pinned') {
      meta.pinned = /^true$/i.test(val);
    } else if (key === 'archived' || key === 'archived_at') {
      meta.archived = /^true$/i.test(val) ? true : isoDate(unquote(val));
    } else {
      meta[key] = unquote(val);
    }
  }

  const body = lines.slice(end + 1).join('\n').replace(/^\n+/, '');
  return { meta, body };
}

function normalizePath(path) {
  const parts = [];
  for (const seg of String(path || '').replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function fileFinder(entries) {
  const byPath = new Map();
  const byName = new Map();
  for (const entry of entries) {
    if (isMarkdown(entry.path)) continue;
    const normPath = normalizePath(entry.path).toLowerCase();
    const name = baseName(normPath);
    byPath.set(normPath, entry);
    if (!byName.has(name)) byName.set(name, entry);
  }
  return (dir, target) => {
    const raw = String(target || '').trim();
    if (!raw || /^(https?:|mailto:|tel:|data:|#)/i.test(raw)) return null;
    const variants = [raw];
    try {
      const decoded = decodeURIComponent(raw);
      if (decoded !== raw) variants.push(decoded);
    } catch { /* keep raw */ }
    for (const v of variants) {
      const resolved = normalizePath(`${dir}${v}`).toLowerCase();
      if (byPath.has(resolved)) return byPath.get(resolved);
      const direct = normalizePath(v).toLowerCase();
      if (byPath.has(direct)) return byPath.get(direct);
      const name = baseName(direct);
      if (byName.has(name)) return byName.get(name);
    }
    return null;
  };
}

// Standalone attachment link line (as written by server/export.js):
// ![name](<files/x.jpg>) or [name](<files/x.pdf>) or ![name](files/x.jpg)
const STANDALONE_LINK = /^\s*(!?)\[([^\]]*)\]\((?:<([^>]+)>|([^)\s]+))\)\s*$/;

// Parses one Markdown document into note fields and resolved attached files.
export function parseMarkdownNote(raw, { path = '', lastModified = null, findFile = () => null } = {}) {
  const { meta, body: initialBody } = parseFrontMatter(raw);
  const dir = normalizePath(path).includes('/') ? `${normalizePath(path).slice(0, normalizePath(path).lastIndexOf('/') + 1)}` : '';
  let body = initialBody;

  let title = typeof meta.title === 'string' ? meta.title.trim() : '';
  const headingMatch = body.match(/^#[ \t]+(.+?)(?:\n+|$)/);
  if (title) {
    // Strip duplicate H1 written by server/export.js right below front matter
    if (headingMatch && headingMatch[1].trim() === title) {
      body = body.slice(headingMatch[0].length);
    }
  } else if (headingMatch) {
    title = headingMatch[1].trim();
    body = body.slice(headingMatch[0].length);
  } else if (path) {
    title = baseName(normalizePath(path)).replace(/\.(md|markdown)$/i, '').trim();
  }

  // Resolve standalone relative file links (e.g. from Notizbuch's export) to attachments
  const files = [];
  const seenFiles = new Set();
  const keptLines = [];
  for (const line of body.split('\n')) {
    const m = line.match(STANDALONE_LINK);
    if (m) {
      const label = m[2].trim();
      const target = m[3] || m[4];
      const found = findFile(dir, target);
      if (found) {
        const key = normalizePath(found.path).toLowerCase();
        if (!seenFiles.has(key)) {
          seenFiles.add(key);
          const name = label || baseName(normalizePath(found.path));
          files.push({
            name,
            type: MIME[extension(name)] || MIME[extension(found.path)] || 'application/octet-stream',
            open: found.open,
          });
        }
        continue; // strip export-generated attachment link from body
      }
    }
    keptLines.push(line);
  }
  body = keptLines.join('\n').trim();

  const fallbackTime = Number.isFinite(lastModified) && lastModified > 0
    ? new Date(lastModified).toISOString()
    : new Date().toISOString();
  const created = isoDate(meta.created || meta.created_at);
  const updated = isoDate(meta.updated || meta.updated_at);
  const created_at = created || updated || fallbackTime;
  const updated_at = updated || created || fallbackTime;

  const inArchiveDir = /(^|\/)archive\//i.test(normalizePath(path));
  const archived_at = typeof meta.archived === 'string'
    ? meta.archived
    : meta.archived === true || inArchiveDir
      ? updated_at
      : null;

  const rawColor = String(meta.color || meta.colour || '').trim().toLowerCase();
  const color = COLORS.has(rawColor) ? rawColor : '';
  const labels = cleanLabels([...(meta.labels || []), ...(meta.tags || [])]);

  return {
    hasFrontMatterCreated: Boolean(created),
    files,
    fields: {
      title: title.slice(0, 300),
      body,
      labels,
      color,
      pinned: Boolean(meta.pinned),
      archived_at,
      created_at,
      updated_at,
    },
  };
}

// files: File[] picked by the user (.md, .markdown, .zip, and optional loose attachment files) →
// { notes: [{ hasFrontMatterCreated, fields, files: [{ name, type, open }] }], unreadable: [names] }
export async function readMarkdownImport(files) {
  const entries = [];
  const unreadable = [];

  for (const file of files) {
    if (isZip(file)) {
      try {
        for (const e of await readZip(file)) {
          if (isJunk(e.name)) continue;
          entries.push({ path: e.name, size: e.size, lastModified: file.lastModified, open: e.open });
        }
      } catch {
        unreadable.push(file.name);
      }
    } else {
      const path = file.webkitRelativePath || file.name;
      if (isJunk(path)) continue;
      entries.push({ path, size: file.size, lastModified: file.lastModified, open: async () => file });
    }
  }

  const findFile = fileFinder(entries);
  const notes = [];

  for (const entry of entries) {
    if (!isMarkdown(entry.path) || entry.size > 5_000_000) continue;
    let text;
    try {
      text = await (await entry.open()).text();
    } catch {
      unreadable.push(baseName(normalizePath(entry.path)));
      continue;
    }
    const note = parseMarkdownNote(text, { path: entry.path, lastModified: entry.lastModified, findFile });
    if (!note.fields.title && !note.fields.body && !note.files.length) continue;
    notes.push(note);
  }

  notes.sort((a, b) => a.fields.created_at.localeCompare(b.fields.created_at));
  return { notes, unreadable };
}
