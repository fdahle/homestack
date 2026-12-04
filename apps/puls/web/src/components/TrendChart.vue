<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

// A small chart for one series, drawn as SVG at the width it gets (phone or computer):
// bars or a line, with an optional band (a target range: low–high, or a line where they're
// equal) and an optional calmer line (avg, e.g. the weight's 7-day mean, then the values are dots).
// Hover or tap shows the point. Gaps (value null) break the line and leave a bar out.
//
// points: [{ key, label (in the tooltip), short (under the axis, a few of them), value, low?, high?, avg?, tone?, at? }]
// tone: 'ok' | 'warn' | 'muted' colours a bar (in the target, over it, still running). at: a
// number (days) for a line whose points aren't evenly apart (measurements): then x follows it.
// tick: how the grid's values are written, when it should be shorter than `format`.
const props = defineProps({
  points: { type: Array, required: true },
  type: { type: String, default: 'line' },
  format: { type: Function, default: (v) => String(v) },
  zero: { type: Boolean, default: null },
  height: { type: Number, default: 150 },
  label: { type: String, default: '' },
  tick: { type: Function, default: null },
});

const box = ref(null);
const width = ref(320);
let observer;
onMounted(() => {
  if (!box.value) return;
  width.value = box.value.clientWidth || 320;
  observer = new ResizeObserver(([entry]) => (width.value = Math.max(160, Math.round(entry.contentRect.width))));
  observer.observe(box.value);
});
onBeforeUnmount(() => observer?.disconnect());

const PAD = { left: 46, right: 8, top: 10, bottom: 22 };
const bars = computed(() => props.type === 'bar');
const fromZero = computed(() => props.zero ?? bars.value);

// A round step for about two to four grid lines: 1, 2 or 5 times a power of ten
function niceStep(span) {
  const raw = span / 2;
  const exp = 10 ** Math.floor(Math.log10(raw));
  const f = raw / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * exp;
}

const range = computed(() => {
  const all = props.points.flatMap((p) => [p.value, p.low, p.high, p.avg]).filter((v) => v != null && Number.isFinite(v));
  if (!all.length) return { min: 0, max: 1, step: 0.5 };
  let min = fromZero.value ? Math.min(0, ...all) : Math.min(...all);
  let max = Math.max(...all);
  if (max === min) {
    max += Math.abs(max) * 0.05 || 1;
    if (!fromZero.value) min -= Math.abs(min) * 0.05 || 1;
  }
  const step = niceStep(max - min);
  return { min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step, step };
});

const plotW = computed(() => width.value - PAD.left - PAD.right);
const plotH = computed(() => props.height - PAD.top - PAD.bottom);
const step = computed(() => plotW.value / Math.max(1, props.points.length));
// Evenly apart, or by `at` when every point has one (and the points are a line)
const timed = computed(() => !bars.value && props.points.length > 1 && props.points.every((p) => Number.isFinite(p.at)));
const span = computed(() => (timed.value ? { from: props.points[0].at, to: props.points.at(-1).at } : null));
const x = (i) => {
  if (!timed.value) return PAD.left + step.value * (i + 0.5);
  const { from, to } = span.value;
  const inset = 6;
  return PAD.left + inset + (plotW.value - 2 * inset) * ((props.points[i].at - from) / (to - from || 1));
};
const y = (v) => PAD.top + plotH.value * (1 - (v - range.value.min) / (range.value.max - range.value.min));

// A few quiet grid lines at round values
const ticks = computed(() => {
  const { min, max, step: by } = range.value;
  const out = [];
  for (let v = min; v <= max + by / 1000; v += by) {
    const value = Math.round(v * 1000) / 1000;
    out.push({ v: value, y: y(value), text: (props.tick || props.format)(value) });
  }
  return out;
});

// A line through the points that have a value (a gap starts a new piece)
function pathOf(key) {
  let d = '';
  let open = false;
  props.points.forEach((p, i) => {
    const v = p[key];
    if (v == null) {
      open = false;
      return;
    }
    d += `${open ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    open = true;
  });
  return d;
}
const line = computed(() => pathOf(props.points.some((p) => p.avg != null) ? 'avg' : 'value'));
const withAvg = computed(() => props.points.some((p) => p.avg != null));

// The band: an area from low to high (a line where they're the same)
const band = computed(() => {
  const pts = props.points.map((p, i) => ({ i, low: p.low, high: p.high })).filter((p) => p.low != null && p.high != null);
  if (!pts.length) return null;
  if (pts.every((p) => p.low === p.high)) return { line: pts.map((p, n) => `${n ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.low).toFixed(1)}`).join('') };
  const half = bars.value ? step.value / 2 : 0;
  const top = pts.map((p, n) => `${n ? 'L' : 'M'}${(x(p.i) - half).toFixed(1)},${y(p.high).toFixed(1)}${half ? `L${(x(p.i) + half).toFixed(1)},${y(p.high).toFixed(1)}` : ''}`).join('');
  const bottom = [...pts].reverse().map((p) => `${half ? `L${(x(p.i) + half).toFixed(1)},${y(p.low).toFixed(1)}` : ''}L${(x(p.i) - half).toFixed(1)},${y(p.low).toFixed(1)}`).join('');
  return { area: `${top}${bottom}Z` };
});

const barW = computed(() => Math.max(2, Math.min(28, step.value * 0.62)));
const base = computed(() => y(Math.max(range.value.min, 0)));
const dotsShown = computed(() => withAvg.value || props.points.length <= 16);

// The labels under the axis: first, middle and last (or all of a week)
const labels = computed(() => {
  const n = props.points.length;
  if (!n) return [];
  const idx = n <= 8 ? props.points.map((_, i) => i) : [...new Set([0, Math.floor((n - 1) / 2), n - 1])];
  return idx.map((i) => ({ i, x: x(i), text: props.points[i].short ?? '' }));
});

// --- hover / tap ---
const active = ref(null);
function pick(event) {
  const rect = event.currentTarget.getBoundingClientRect();
  const at = event.clientX - rect.left;
  if (timed.value) {
    let best = null;
    props.points.forEach((p, i) => {
      if (p.value != null && (best == null || Math.abs(x(i) - at) < Math.abs(x(best) - at))) best = i;
    });
    active.value = best;
    return;
  }
  const i = Math.floor((at - PAD.left) / step.value);
  active.value = i >= 0 && i < props.points.length ? i : null;
}
const tip = computed(() => {
  if (active.value == null) return null;
  const p = props.points[active.value];
  const parts = [];
  if (p.value != null) parts.push(props.format(p.value));
  if (p.avg != null && withAvg.value) parts.push(`Ø ${props.format(p.avg)}`);
  if (p.low != null && p.high != null) parts.push(p.low === p.high ? `→ ${props.format(p.low)}` : `${props.format(p.low)}–${props.format(p.high)}`);
  const left = Math.min(Math.max(x(active.value), 70), width.value - 70);
  return { label: p.label, text: parts.join(' · ') || '–', left };
});
</script>

<template>
  <div ref="box" class="trend-chart" @pointerleave="active = null">
    <svg
      :width="width" :height="height" :viewBox="`0 0 ${width} ${height}`" role="img" :aria-label="label"
      @pointermove="pick" @pointerdown="pick"
    >
      <g class="tc-grid">
        <line v-for="tk in ticks" :key="tk.y" :x1="PAD.left" :x2="width - PAD.right" :y1="tk.y" :y2="tk.y" />
        <text v-for="tk in ticks" :key="`t${tk.y}`" :x="PAD.left - 6" :y="tk.y + 4" text-anchor="end">{{ tk.text }}</text>
      </g>
      <path v-if="band?.area" class="tc-band" :d="band.area" />
      <path v-if="band?.line" class="tc-target" :d="band.line" />
      <line v-if="active != null" class="tc-cross" :x1="x(active)" :x2="x(active)" :y1="PAD.top" :y2="height - PAD.bottom" />

      <template v-if="bars">
        <template v-for="(p, i) in points" :key="p.key">
          <rect
            v-if="p.value != null && p.value > range.min" class="tc-bar" :class="[p.tone && `tone-${p.tone}`, { active: active === i }]"
            :x="x(i) - barW / 2" :y="Math.min(y(p.value), base - 1)" :width="barW" :height="Math.max(1, base - y(p.value))" rx="3"
          />
        </template>
      </template>
      <template v-else>
        <path class="tc-line" :d="line" />
        <template v-if="dotsShown">
          <circle
            v-for="(p, i) in points" v-show="p.value != null" :key="p.key" :cx="x(i)" :cy="p.value != null ? y(p.value) : 0"
            :r="active === i ? 4.5 : withAvg ? 2.5 : 3" class="tc-dot" :class="{ raw: withAvg, active: active === i }"
          />
        </template>
      </template>

      <g class="tc-axis">
        <text v-for="l in labels" :key="l.i" :x="l.x" :y="height - 6" text-anchor="middle">{{ l.text }}</text>
      </g>
    </svg>
    <div v-if="tip" class="tc-tip" :style="{ left: `${tip.left}px` }">
      <strong>{{ tip.label }}</strong> {{ tip.text }}
    </div>
  </div>
</template>
