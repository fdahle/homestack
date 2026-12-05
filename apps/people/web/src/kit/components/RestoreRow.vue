<!-- Copied from kit/web/components/RestoreRow.vue by kit/sync.mjs. Change it there, not here. -->
<script setup>
import { ref } from 'vue';
import { api } from '../api.js';
import { lang, t } from '../i18n.js';
import { errorText, showToast } from '../util.js';
import SettingsRow from './SettingsRow.vue';

// "Restore a backup", in GeneralSettings beside the export: picks a file from GET
// /api/export.json, checks that it is this app's, asks (with what it holds and what happens to
// what is here), and sends it to POST /api/restore (kit/server/backup.js). Then `restored`
// with the server's answer, for the app to load its data again (an offline app: sync).
//   app:  the app's id, as its export names it ('todo')
//   what: (backup) → a sentence on what is in it and what happens, for the question; without
//         it, "What is here now will be replaced by the backup."
//   hint: under the label, instead of the kit's
const props = defineProps({
  app: { type: [String, Array], required: true },
  what: Function,
  hint: String,
  path: { type: String, default: '/restore' },
});
const emit = defineEmits(['restored']);
const input = ref(null);
const busy = ref(false);

const stamp = (backup) => {
  const at = new Date(backup.exportedAt ?? backup.exported_at ?? '');
  return Number.isNaN(at.getTime()) ? '?' : new Intl.DateTimeFormat(lang.value, { dateStyle: 'medium', timeStyle: 'short' }).format(at);
};

async function picked(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || busy.value) return;
  let backup;
  try {
    backup = JSON.parse(await file.text());
  } catch {
    backup = null;
  }
  const expected = Array.isArray(props.app) ? props.app : [props.app];
  if (!backup || !expected.includes(backup.app)) return showToast(t('backup.not_a_backup'));
  if (!window.confirm(t('backup.confirm', { date: stamp(backup), what: props.what?.(backup) || t('backup.replaces') }))) return;
  busy.value = true;
  try {
    const result = await api(props.path, { method: 'POST', body: backup });
    emit('restored', result);
    showToast(t('backup.restored'));
  } catch (err) {
    const text = err.code === 'bad_backup' || err.code === 'not_a_backup' ? t(`backup.${err.code}`) : errorText(err);
    showToast(err.data?.detail ? `${text} (${err.data.detail})` : text);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <SettingsRow icon="upload" :label="t('backup.restore')" :hint="busy ? t('backup.restoring') : hint || t('backup.restoreHint')" action @click="input.click()" />
  <input ref="input" type="file" accept="application/json,.json" hidden @change="picked" />
</template>
