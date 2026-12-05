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
import RestoreRow from '../kit/components/RestoreRow.vue';

// The settings as a list: marking posts from the blog itself opens as a page (beside the list on
// a computer); scanning all blogs, OPML and backup export/restore happen right here
const importInput = ref(null);
const opmlInput = ref(null);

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

async function importOpml(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const result = await api('/import/opml', { method: 'POST', body: { opml: await file.text() } });
    if (!result.total) showToast(t('tools.opmlEmpty'));
    else showToast(t('tools.opmlImported', { added: result.added, skipped: result.skipped }));
  } catch (err) {
    showToast(errorText(err));
  }
}

const restoreWhat = (backup) => {
  const blogs = Array.isArray(backup.blogs) ? backup.blogs : [];
  const articles = blogs.reduce((n, b) => n + (Array.isArray(b?.articles) ? b.articles.length : 0), 0);
  return t('tools.restoreWhat', { blogs: blogs.length, articles });
};
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup title="Backlog">
        <SettingsRow icon="check" :label="t('tools.mark')" to="/settings/mark" />
        <SettingsRow icon="refresh" :label="t('tools.scanAll')" action @click="scanAll" />
        <SettingsRow icon="download" :label="t('tools.opmlExport')" :hint="t('tools.opmlExportHint')" href="/api/export.opml" download />
        <SettingsRow icon="upload" :label="t('tools.opmlImport')" :hint="t('tools.opmlImportHint')" action @click="opmlInput.click()" />
      </SettingsGroup>
      <input ref="opmlInput" type="file" accept=".opml,.xml,application/xml,text/xml" hidden @change="importOpml" />

      <GeneralSettings>
        <SettingsRow icon="download" :label="t('tools.export')" :hint="t('tools.exportHint')" href="/api/export.json" download />
        <RestoreRow app="backlog" :what="restoreWhat" />
        <SettingsRow icon="upload" :label="t('tools.import')" :hint="t('tools.importHint')" action @click="importInput.click()" />
      </GeneralSettings>
      <input ref="importInput" type="file" accept="application/json,.json" hidden @change="importFile" />
    </main>
  </SplitView>
</template>
