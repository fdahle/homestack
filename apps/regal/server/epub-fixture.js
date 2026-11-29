// Small EPUBs for the tests: a zip writer and a book builder.
//
//   makeZip([{ name, data, store }])  → Buffer (deflated unless store)
//   makeEpub({ title, language, chapters: [{ title, paragraphs, file }], toc: 'nav' | 'ncx' | 'none',
//              front: true (a cover and title page before the chapters) })  → Buffer

import { deflateRawSync } from 'node:zlib';

// CRC-32 as zip wants it
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function makeZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8');
    const packed = e.store ? data : deflateRawSync(data);
    const name = Buffer.from(e.name, 'utf8');
    const method = e.store ? 0 : 8;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800 | (e.encrypted ? 1 : 0), 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, packed);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x800 | (e.encrypted ? 1 : 0), 8);
    dir.writeUInt16LE(method, 10);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);
    offset += 30 + name.length + packed.length;
  }
  const centralSize = central.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

const page = (title, body) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>${title || ''}</title><style>p { margin: 0 }</style></head>
<body>
${body}
</body>
</html>`;

const chapterBody = (c) => `<section>${c.title ? `<h1 id="${c.id || ''}">${c.title}</h1>` : ''}\n${c.paragraphs.map((p) => `<p>${p}</p>`).join('\n')}</section>`;

export function makeEpub({ title = 'Testbuch', language = 'de', chapters, toc = 'nav', front = false }) {
  const files = new Map(); // file → [chapters in it]
  chapters.forEach((c, i) => {
    const file = c.file || `text/ch${i + 1}.xhtml`;
    if (!files.has(file)) files.set(file, []);
    files.get(file).push({ ...c, id: c.id || (c.file ? `c${i + 1}` : '') });
  });
  const items = [];
  const entries = [{ name: 'mimetype', data: 'application/epub+zip', store: true }];
  entries.push({ name: 'META-INF/container.xml', data: '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' });
  if (front) {
    entries.push({ name: 'OEBPS/text/cover.xhtml', data: page('Cover', '<div><img src="../cover.jpg" alt="Cover"/></div>') });
    entries.push({ name: 'OEBPS/text/title.xhtml', data: page(title, `<h1>${title}</h1><p>Roman</p><p>© 2024 Verlag</p>`) });
    items.push({ id: 'cover', href: 'text/cover.xhtml' }, { id: 'titlepage', href: 'text/title.xhtml' });
  }
  [...files.entries()].forEach(([file, list], i) => {
    entries.push({ name: `OEBPS/${file}`, data: page(list[0].title, list.map(chapterBody).join('\n')) });
    items.push({ id: `f${i + 1}`, href: file });
  });
  const tocEntries = chapters.map((c, i) => {
    const file = c.file || `text/ch${i + 1}.xhtml`;
    const id = c.id || (c.file ? `c${i + 1}` : '');
    return { title: c.title, href: id && c.file ? `${file}#${id}` : file };
  }).filter((e) => e.title);
  const manifest = items.map((it) => `<item id="${it.id}" href="${it.href}" media-type="application/xhtml+xml"/>`);
  if (toc === 'nav') {
    entries.push({ name: 'OEBPS/nav.xhtml', data: page('Inhalt', `<nav epub:type="toc"><ol>${tocEntries.map((e) => `<li><a href="${e.href}">${e.title}</a></li>`).join('')}</ol></nav>`) });
    manifest.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  }
  if (toc === 'ncx') {
    entries.push({
      name: 'OEBPS/toc.ncx',
      data: `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${tocEntries
        .map((e, i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${e.title}</text></navLabel><content src="${e.href}"/></navPoint>`).join('')}</navMap></ncx>`,
    });
    manifest.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
  }
  const spine = items.map((it) => `<itemref idref="${it.id}"/>`).join('');
  entries.push({
    name: 'OEBPS/content.opf',
    data: `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:language>${language}</dc:language></metadata><manifest>${manifest.join('')}</manifest><spine${toc === 'ncx' ? ' toc="ncx"' : ''}>${spine}</spine></package>`,
  });
  return makeZip(entries);
}

// A paragraph of n words, with a word to recognise it by
export const words = (n, marker = '') => [marker, ...Array.from({ length: n - (marker ? 1 : 0) }, (_, i) => `wort${i % 50}`)].filter(Boolean).join(' ') + '.';
