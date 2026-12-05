<script setup>
import { computed, onMounted, ref } from 'vue';
import { api, refreshFriends } from '../api.js';
import { t } from '../i18n.js';
import { errorText, showToast } from '../util.js';
import { loadSettings, settings } from '../settings.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import RestoreRow from '../kit/components/RestoreRow.vue';

// The settings as a list; reminders, the calendar and WhatsApp open as a page, beside the list
// on a computer
onMounted(loadSettings);

const reminders = computed(() => {
  const n = settings.value?.pushDevices;
  if (n == null) return {};
  return n ? { state: 'ok', value: n === 1 ? t('settings.devicesOne') : t('settings.devicesMany', { n }) } : { state: 'off', value: t('settings.off') };
});
const whatsappNames = computed(() => settings.value?.whatsappMe.join(', ') || null);

const vcardInput = ref(null);
const importingVcard = ref(false);
async function importVcard(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || importingVcard.value) return;
  importingVcard.value = true;
  try {
    const vcard = await file.text();
    const { added, skipped } = await api('/import/vcard', { method: 'POST', body: { vcard } });
    refreshFriends();
    showToast(skipped ? t('settings.vcardImportedSkipped', { added, skipped }) : t('settings.vcardImported', { added }));
  } catch (err) {
    showToast(errorText(err));
  } finally {
    importingVcard.value = false;
  }
}
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup title="Contacts">
        <SettingsRow icon="bell" :label="t('settings.reminders')" v-bind="reminders" to="/settings/reminders" />
        <SettingsRow icon="users" :label="t('settings.circles')" to="/settings/circles" />
      </SettingsGroup>

      <SettingsGroup :title="t('account.connections')">
        <SettingsRow icon="calendar" :label="t('settings.calendar')" to="/settings/calendar" />
        <SettingsRow icon="chat" label="WhatsApp" :value="whatsappNames" to="/settings/whatsapp" />
      </SettingsGroup>

      <GeneralSettings>
        <SettingsRow icon="download" :label="t('settings.vcardExport')" :hint="t('settings.vcardExportHint')" href="/api/export.vcf" download />
        <SettingsRow icon="upload" :label="t('settings.vcardImport')" :hint="importingVcard ? t('settings.vcardImporting') : t('settings.vcardImportHint')" action @click="vcardInput.click()" />
        <input ref="vcardInput" type="file" accept=".vcf,text/vcard,text/x-vcard" hidden @change="importVcard" />
        <SettingsRow icon="download" :label="t('settings.export')" :hint="t('settings.exportHint')" href="/api/export.json" download />
        <SettingsRow icon="camera" :label="t('settings.exportPhotos')" :hint="t('settings.exportPhotosHint')" href="/api/export.json?photos=1" download />
        <RestoreRow :app="['contacts', 'people', 'stammtisch']" :what="(b) => t('settings.restoreWhat', { friends: b.friends?.length ?? 0, events: b.events?.length ?? 0 })" @restored="refreshFriends" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
