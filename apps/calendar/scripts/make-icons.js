// Calendar's icon: a calendar sheet with two rings and one day marked, white on petrol blue (the
// homestack icon style, drawn by scripts/kit/icons.js). Run with `npm run icons`; the output is
// committed in web/public/.

import { WHITE, writeIcons } from './kit/icons.js';

const ACCENT = [27, 94, 138];

// In the unit square: the sheet's outline, its top band filled, the rings above it, a day
const SHEET = { x0: 0.2, x1: 0.8, y0: 0.26, y1: 0.8 };
const LINE = 0.06;
const BAND = 0.42; // the top band ends here
const RINGS = [0.36, 0.64];
const RING = { w: 0.06, y0: 0.17, y1: 0.31 };
const DAY = { x0: 0.53, x1: 0.68, y0: 0.55, y1: 0.69 };

const inBox = (x, y, b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;

function glyph(x, y) {
  if (RINGS.some((cx) => Math.abs(x - cx) <= RING.w / 2 && y >= RING.y0 && y <= RING.y1)) return WHITE;
  if (inBox(x, y, DAY)) return WHITE;
  if (!inBox(x, y, SHEET)) return null;
  if (y <= BAND) return WHITE;
  const edge = x - SHEET.x0 <= LINE || SHEET.x1 - x <= LINE || SHEET.y1 - y <= LINE;
  return edge ? WHITE : null;
}

const p = (v) => Math.round(v * 1000) / 10;
const svg = [
  `<path d="M${p(SHEET.x0)} ${p(SHEET.y0)}H${p(SHEET.x1)}V${p(SHEET.y1)}H${p(SHEET.x0)}Z M${p(SHEET.x0 + LINE)} ${p(BAND)}V${p(SHEET.y1 - LINE)}H${p(SHEET.x1 - LINE)}V${p(BAND)}Z" fill="#fff" fill-rule="evenodd"/>`,
  ...RINGS.map((cx) => `<rect x="${p(cx - RING.w / 2)}" y="${p(RING.y0)}" width="${p(RING.w)}" height="${p(RING.y1 - RING.y0)}" rx="${p(RING.w / 2)}" fill="#fff"/>`),
  `<rect x="${p(DAY.x0)}" y="${p(DAY.y0)}" width="${p(DAY.x1 - DAY.x0)}" height="${p(DAY.y1 - DAY.y0)}" fill="#fff"/>`,
].join('');

writeIcons({ accent: ACCENT, glyph, svg, out: new URL('../web/public/', import.meta.url) });
