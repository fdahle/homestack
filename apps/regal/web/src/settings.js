import { ref } from 'vue';
import { api } from './kit/api.js';
import { t } from './i18n.js';
import { errorText, showToast } from './util.js';

// The server's settings (GET /api/settings), shared by the settings list and its pages: the list
// loads them, a page changes them.
export const settings = ref(null);

export async function loadSettings() {
  try {
    settings.value = await api('/settings');
  } catch (err) {
    showToast(errorText(err));
  }
}

export async function patchSettings(body) {
  try {
    settings.value = await api('/settings', { method: 'PATCH', body });
    showToast(t('saved'));
  } catch (err) {
    showToast(errorText(err));
  }
}
