// Private and work mode on this device, and your layouts (the same on every device, saved on
// Start's server: server/prefs.js). The rules themselves are in lib/modes.js.
//
//   prefs        the saved prefs (null until loaded)
//   device       what this device is set to: 'auto' (the schedule), 'private' or 'work'
//   mode         the mode shown now ('private' or 'work')
//   setMode(m)   the switch on the page: holds until the day ends
//   savePrefs(next)  the whole prefs, changed; shown at once, sent to the server

import { computed, ref } from 'vue';
import { api } from './kit/api.js';
import { rememberedRef } from './kit/util.js';
import { DEVICE, modeFor, overrideFor } from './lib/modes.js';

export const prefs = ref(null);
export const device = rememberedRef('start.device', 'auto', { allowed: DEVICE });
const override = rememberedRef('start.override', 'none');

// Kept current, so the schedule switches by itself while the page is open
const now = ref(new Date());
setInterval(() => (now.value = new Date()), 30_000);

const context = () => ({ device: device.value, schedule: prefs.value?.schedule, now: now.value });
export const mode = computed(() => modeFor({ ...context(), override: override.value }));

export function setMode(next) {
  now.value = new Date();
  override.value = overrideFor(next, context());
}

let loading = null;
export function loadPrefs() {
  loading ??= api('/prefs').then((p) => (prefs.value = p)).finally(() => (loading = null));
  return loading;
}

// The last change wins: an answer to an older one that arrives late is left alone
let sent = 0;
export async function savePrefs(next) {
  const before = prefs.value;
  const mine = ++sent;
  prefs.value = next;
  try {
    const saved = await api('/prefs', { method: 'PUT', body: next });
    if (mine === sent) prefs.value = saved;
  } catch (err) {
    if (mine === sent) prefs.value = before;
    throw err;
  }
}

// The layout of the mode shown, and a change to it
export const layout = computed(() => prefs.value?.layouts[mode.value] ?? { apps: {}, cards: {} });
export function saveLayout(part, value) {
  const p = prefs.value;
  return savePrefs({ ...p, layouts: { ...p.layouts, [mode.value]: { ...p.layouts[mode.value], [part]: value } } });
}
