import { ref } from 'vue';
import { api } from './api.js';

// The server's settings (GET /api/settings: IGDB and Steam), shared by the settings list and its
// pages. Unknown (null) when they can't be loaded.
export const settings = ref(null);

export async function loadSettings() {
  try {
    settings.value = await api('/settings');
  } catch {
    // shown as unknown
  }
}
