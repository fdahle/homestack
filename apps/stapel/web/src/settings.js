import { ref } from 'vue';
import { api } from './api.js';

// What the server says about its data sources (GET /api/system: GCD, Comic Vine, the background
// worker), shared by the settings list and the page of the sources
export const system = ref(null);

export async function loadSystem() {
  try {
    system.value = await api('/system');
  } catch {
    // shown as unknown
  }
}
