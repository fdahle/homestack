// Private and work mode, and the layout each one has: plain functions (no Vue), so they can be
// tested on their own. The state around them is in ../modes.js.

export const MODES = ['private', 'work'];
// What a device is set to: follow the schedule, or always one mode
export const DEVICE = ['auto', 'private', 'work'];

const pad = (n) => String(n).padStart(2, '0');
export const dayOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

// Is `date` inside the work hours? schedule: { on, days: [1..7] (Monday is 1), from, to: 'HH:MM' }
export function inWorkHours(schedule, date) {
  if (!schedule?.on) return false;
  const weekday = ((date.getDay() + 6) % 7) + 1;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return schedule.days.includes(weekday) && time >= schedule.from && time < schedule.to;
}

// The mode without the switch on the page: the device's own, or the schedule's
export function baseMode({ device, schedule, now }) {
  if (device === 'private' || device === 'work') return device;
  return inWorkHours(schedule, now) ? 'work' : 'private';
}

// The switch on the page holds for the day it was used: "work@2026-12-03"
export function modeFor({ device, override, schedule, now }) {
  const [mode, day] = String(override || '').split('@');
  if (MODES.includes(mode) && day === dayOf(now)) return mode;
  return baseMode({ device, schedule, now });
}

// The override to keep after switching to `mode`: none when that is what it would be anyway
export function overrideFor(mode, { device, schedule, now }) {
  return mode === baseMode({ device, schedule, now }) ? 'none' : `${mode}@${dayOf(now)}`;
}

// items: [{ id, … }] in their usual order; layout: { order: [ids], hidden: [ids] }
// → { shown, hidden }: in the layout's order, what it doesn't name after it as it came
export function arrange(items, layout = {}) {
  const order = layout.order || [];
  const hide = new Set(layout.hidden || []);
  const rank = (item) => {
    const i = order.indexOf(item.id);
    return i === -1 ? order.length + items.indexOf(item) : i;
  };
  const sorted = [...items].sort((a, b) => rank(a) - rank(b));
  return { shown: sorted.filter((x) => !hide.has(x.id)), hidden: sorted.filter((x) => hide.has(x.id)) };
}

// The layout after moving `id` by `step` (-1 up, +1 down) among `items` (all of them, shown
// and hidden, in the current order). The order then names every item, so it stays put.
export function move(items, layout, id, step) {
  const ids = items.map((x) => x.id);
  const from = ids.indexOf(id);
  const to = from + step;
  if (from === -1 || to < 0 || to >= ids.length) return layout;
  ids.splice(to, 0, ids.splice(from, 1)[0]);
  return { ...layout, order: ids };
}

// The layout with `id` moved to where `target` is (dragging one onto another)
export function moveTo(items, layout, id, target) {
  const ids = items.map((x) => x.id);
  const from = ids.indexOf(id);
  const to = ids.indexOf(target);
  if (from === -1 || to === -1 || from === to) return layout;
  ids.splice(to, 0, ids.splice(from, 1)[0]);
  return { ...layout, order: ids };
}

export function toggleHidden(layout, id) {
  const hidden = new Set(layout.hidden || []);
  if (hidden.has(id)) hidden.delete(id);
  else hidden.add(id);
  return { ...layout, hidden: [...hidden] };
}
