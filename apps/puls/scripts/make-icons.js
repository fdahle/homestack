// Puls's icon: a heartbeat line, white on pulse red (the homestack icon style, drawn by
// scripts/kit/icons.js). Run with `npm run icons`; the output is committed in web/public/.

import { WHITE, writeIcons } from './kit/icons.js';

const ACCENT = [200, 50, 47];

// The line in the unit square: flat, a small bump, the big spike up and down, flat again
const LINE = [[0.2, 0.53], [0.36, 0.53], [0.42, 0.44], [0.48, 0.53], [0.54, 0.53], [0.6, 0.27], [0.67, 0.73], [0.72, 0.53], [0.8, 0.53]];
const WIDTH = 0.07;

function distToSegment(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

function glyph(x, y) {
  for (let i = 0; i < LINE.length - 1; i++) {
    if (distToSegment(x, y, LINE[i], LINE[i + 1]) <= WIDTH / 2) return WHITE;
  }
  return null;
}

// The same picture as SVG on a 100×100 canvas
const p = (v) => Math.round(v * 1000) / 10;
const d = LINE.map(([x, y], i) => `${i ? 'L' : 'M'}${p(x)} ${p(y)}`).join('');
const svg = `<path d="${d}" fill="none" stroke="#fff" stroke-width="${p(WIDTH)}" stroke-linecap="round" stroke-linejoin="round"/>`;

writeIcons({ accent: ACCENT, glyph, svg, out: new URL('../web/public/', import.meta.url) });
