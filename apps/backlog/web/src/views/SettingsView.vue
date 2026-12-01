<script setup>
import { ref } from 'vue';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { errorText, showToast } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';

// The settings as a list: marking posts from the blog itself opens as a page (beside the list on
// a computer); searching all blogs, export and import happen right here
const importInput = ref(null);

async function scanAll() {
  await api('/scan-all', { method: 'POST' });
  showToast(t('tools.scanStarted'));
}

async function importFile(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const result = await api('/import', { method: 'POST', body: JSON.parse(await file.text()) });
    showToast(t('tools.imported', { n: result.blogsAdded }));
  } catch (err) {
    showToast(err.data?.message || errorText(err));
  }
}
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup title="Backlog">
        <SettingsRow icon="check" :label="t('tools.mark')" to="/settings/mark" />
        <SettingsRow icon="refresh" :label="t('tools.scanAll')" action @click="scanAll" />
      </SettingsGroup>

      <GeneralSettings>
        <SettingsRow icon="download" :label="t('tools.export')" :hint="t('tools.exportHint')" href="/api/export.json" download />
        <SettingsRow icon="upload" :label="t('tools.import')" :hint="t('tools.importHint')" action @click="importInput.click()" />
      </GeneralSettings>
      <input ref="importInput" type="file" accept="application/json,.json" hidden @change="importFile" />
    </main>
  </SplitView>
</template>
