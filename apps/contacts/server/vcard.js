// vCard 3.0 import and export for Contacts: brings contacts in from a phone, Apple Contacts,
// Google Contacts or Outlook (.vcf), and exports your active contacts back out.
// Supports vCard 2.1, 3.0 and 4.0 folded lines, escaped commas/semicolons/newlines, and
// QUOTED-PRINTABLE UTF-8 values.

const escapeVal = (s) => String(s ?? '')
  .replace(/\\/g, '\\\\')
  .replace(/;/g, '\\;')
  .replace(/,/g, '\\,')
  .replace(/\r\n|\r|\n/g, '\\n');

const unescapeVal = (s) => String(s ?? '')
  .replace(/\\n/gi, '\n')
  .replace(/\\,/g, ',')
  .replace(/\\;/g, ';')
  .replace(/\\\\/g, '\\');

// Decode vCard 2.1 QUOTED-PRINTABLE (UTF-8) values
function decodeQP(raw) {
  const cleaned = raw.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(cleaned.charCodeAt(i));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function foldLine(line) {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts = [];
  let start = 0;
  while (start < bytes.length) {
    let end = Math.min(start + (start ? 74 : 75), bytes.length);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    parts.push(bytes.subarray(start, end).toString('utf8'));
    start = end;
  }
  return parts.join('\r\n ');
}

export function exportVcard(contacts) {
  const cards = [];
  for (const c of contacts) {
    if (c.archived || !c.name) continue;
    const parts = c.name.trim().split(/\s+/);
    const last = parts.length > 1 ? parts.pop() : '';
    const first = parts.join(' ');
    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${escapeVal(c.name)}`,
      `N:${escapeVal(last)};${escapeVal(first)};;;`,
    ];
    if (c.nickname) lines.push(`NICKNAME:${escapeVal(c.nickname)}`);
    if (c.company) lines.push(`ORG:${escapeVal(c.company)}`);
    if (c.role) lines.push(`TITLE:${escapeVal(c.role)}`);
    if (c.phone) lines.push(`TEL;TYPE=CELL:${c.phone.replace(/[\r\n]/g, ' ').trim()}`);
    if (c.email) lines.push(`EMAIL;TYPE=INTERNET:${c.email.replace(/[\r\n]/g, '').trim()}`);
    if (c.address || c.city) {
      const street = (c.address || '').replace(/\r?\n/g, ', ');
      lines.push(`ADR;TYPE=HOME:;;${escapeVal(street)};${escapeVal(c.city || '')};;;`);
    }
    if (c.birthday) {
      // Standard YYYY-MM-DD or vCard 4/3 yearless --MM-DD
      lines.push(`BDAY:${c.birthday}`);
    }
    const cats = [...(c.circles || [])];
    if (c.relation && c.relation !== 'friend' && !cats.some((x) => x.toLowerCase() === c.relation)) cats.push(c.relation);
    if (cats.length) lines.push(`CATEGORIES:${cats.map(escapeVal).join(',')}`);
    if (c.notes) lines.push(`NOTE:${escapeVal(c.notes)}`);
    lines.push('END:VCARD');
    cards.push(lines.map(foldLine).join('\r\n'));
  }
  return cards.join('\r\n') + (cards.length ? '\r\n' : '');
}

// The relations as written into CATEGORIES on export (exportVcard)
const RELATION_WORDS = ['friend', 'colleague', 'family', 'other'];

function parseBirthday(raw) {
  const s = String(raw || '').trim().replace(/T.*$/, '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^--\d{2}-\d{2}$/.test(s)) return s;
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  const yearless = /^--(\d{2})(\d{2})$/.exec(s);
  if (yearless) return `--${yearless[1]}-${yearless[2]}`;
  return null;
}

// Parse a .vcf string → [{ name, nickname, company, role, phone, email, address, city, birthday, notes, circles, relation }]
export function parseVcard(input) {
  const rawText = String(input || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawBlocks = rawText.split(/BEGIN:VCARD/i).slice(1);
  const out = [];

  for (const block of rawBlocks) {
    const endIdx = block.search(/END:VCARD/i);
    const body = endIdx >= 0 ? block.slice(0, endIdx) : block;
    // Unfold RFC 6350/2426 continuations (newline + space/tab) and QP soft breaks (= + newline)
    const lines = body
      .replace(/=\n(?![A-Z0-9-]+[:;])/gi, '')
      .replace(/\n[ \t]/g, '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const card = {
      name: '', nickname: null, company: null, role: null, phone: null, email: null,
      address: null, city: null, birthday: null, notes: null, circles: [], relation: 'friend',
    };
    let nFallback = '';

    for (const line of lines) {
      const colon = line.indexOf(':');
      if (colon < 1) continue;
      const head = line.slice(0, colon);
      let val = line.slice(colon + 1);
      const [rawProp, ...paramParts] = head.split(';');
      // Strip item grouping prefixes like "item1.EMAIL"
      const prop = rawProp.replace(/^[^.]+\./, '').toUpperCase();
      const params = paramParts.join(';').toUpperCase();
      if (params.includes('QUOTED-PRINTABLE')) val = decodeQP(val);
      const decoded = unescapeVal(val).trim();
      if (!decoded) continue;

      if (prop === 'FN' && !card.name) {
        card.name = decoded.slice(0, 200);
      } else if (prop === 'N' && !nFallback) {
        const [last = '', first = '', middle = ''] = val.split(';').map((p) => unescapeVal(p).trim());
        nFallback = [first, middle, last].filter(Boolean).join(' ').slice(0, 200);
      } else if (prop === 'NICKNAME' && !card.nickname) {
        card.nickname = decoded.split(',')[0].trim().slice(0, 200) || null;
      } else if (prop === 'ORG' && !card.company) {
        card.company = val.split(';').map((p) => unescapeVal(p).trim()).filter(Boolean).join(' · ').slice(0, 200) || null;
      } else if (prop === 'TITLE' && !card.role) {
        card.role = decoded.slice(0, 200);
      } else if (prop === 'TEL' && !card.phone) {
        card.phone = decoded.slice(0, 200);
      } else if (prop === 'EMAIL' && !card.email) {
        card.email = decoded.slice(0, 200);
      } else if (prop === 'ADR' && !card.address && !card.city) {
        // PO Box; Extended; Street; City; Region; Postal; Country
        const [, , street = '', city = '', region = '', postal = '', country = ''] = val.split(';').map((p) => unescapeVal(p).trim());
        const addrLines = [street, [postal, city].filter(Boolean).join(' '), region, country].filter(Boolean);
        if (addrLines.length) card.address = addrLines.join('\n').slice(0, 500);
        if (city) card.city = city.slice(0, 200);
      } else if (prop === 'BDAY' && !card.birthday) {
        card.birthday = parseBirthday(decoded);
      } else if (prop === 'NOTE' && !card.notes) {
        card.notes = decoded.slice(0, 10_000);
      } else if (prop === 'CATEGORIES') {
        for (const cat of val.split(',').map((c) => unescapeVal(c).trim()).filter(Boolean)) {
          const low = cat.toLowerCase();
          if (['colleague', 'kollege', 'kollegen', 'work', 'arbeit'].includes(low)) card.relation = 'colleague';
          else if (['family', 'familie'].includes(low)) card.relation = 'family';
          // The relation as exported above ("colleague") is not a circle of its own
          if (RELATION_WORDS.includes(low)) continue;
          if (card.circles.length < 20 && !card.circles.some((c) => c.toLowerCase() === low)) card.circles.push(cat.slice(0, 60));
        }
      }
    }

    if (!card.name) card.name = nFallback;
    // A company alone doesn't make someone a colleague: only a category saying so does
    if (!card.name) continue;
    out.push(card);
  }
  return out;
}
