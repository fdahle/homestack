import { computed, ref } from 'vue'

// This device's settings (localStorage): the start view, map style, routing key and so on
const KEY = 'mapper_settings'
// Bumped on every save so computed values that read settings (e.g. the ORS key) re-evaluate.
export const settingsRevision = ref(0)
export function loadSettings() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch { return {} }
}
export function saveSettings(patch) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...loadSettings(), ...patch })) } catch { /* storage can be unavailable */ }
  settingsRevision.value++
}
// The settings as they are now, following every save (the settings pages show them)
export const currentSettings = computed(() => (settingsRevision.value, loadSettings()))

// What a missing setting means
export const DEFAULT_EXCLUDED = ['waste_basket', 'bench']
export const DEFAULT_RADIUS = 25
