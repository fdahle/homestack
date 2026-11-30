// Start's icon: a house with a door, white on graphite (the homestack icon style, drawn by
// scripts/kit/icons.js). Run with `npm run icons`; the output is committed in web/public/.

import { WHITE, writeIcons } from './kit/icons.js';

const ACCENT = [65, 70, 79];

// In the unit square: a roof (triangle), the walls under it, a door cut out of them
const ROOF = { top: 0.2, base: 0.5, x0: 0.17, x1: 0.83 };
const WALLS = { x0: 0.27, x1: 0.73, y0: 0.46, y1: 0.8 };
const DOOR = { x0: 0.44, x1: 0.56, y0: 0.6, y1: 0.8 };
const CX = 0.5;

function glyph(x, y) {
  if (x >= DOOR.x0 && x <= DOOR.x1 && y >= DOOR.y0 && y <= DOOR.y1) return null;
  if (x >= WALLS.x0 && x <= WALLS.x1 && y >= WALLS.y0 && y <= WALLS.y1) return WHITE;
  // The roof: wider the further down, up to its base
  if (y >= ROOF.top && y <= ROOF.base) {
    const half = ((y - ROOF.top) / (ROOF.base - ROOF.top)) * (ROOF.x1 - CX);
    if (Math.abs(x - CX) <= half) return WHITE;
  }
  return null;
}

const p = (v) => Math.round(v * 1000) / 10;
const svg = `<path d="M${p(CX)} ${p(ROOF.top)}L${p(ROOF.x1)} ${p(ROOF.base)}H${p(WALLS.x1)}V${p(WALLS.y1)}H${p(DOOR.x1)}V${p(DOOR.y0)}H${p(DOOR.x0)}V${p(WALLS.y1)}H${p(WALLS.x0)}V${p(ROOF.base)}H${p(ROOF.x0)}Z" fill="#fff"/>`;

writeIcons({ accent: ACCENT, glyph, svg, out: new URL('../web/public/', import.meta.url) });
