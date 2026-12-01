import { ref } from 'vue';
import { api } from './api.js';

// The server's settings (GET /api/settings: reminders, the calendar address, WhatsApp names),
// shared by the settings list and its pages: the list loads them, a page puts the server's
// answer to a change back here
export const settings = ref(null);

export async function loadSettings() {
  settings.value = await api('/settings');
}
