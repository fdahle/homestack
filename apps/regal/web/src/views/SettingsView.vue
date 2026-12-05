<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { t } from '../i18n.js';
import { fade, FADES, relativeDay } from '../util.js';
import { loadSettings, patchSettings, settings } from '../settings.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import RestoreRow from '../kit/components/RestoreRow.vue';
import { people } from '../people.js';

// The settings as a list: the small ones change right here, the bigger ones (Calibre, the
// Lesehilfe, the book data, the import, the account) open as a page, beside the list on a computer.
onMounted(loadSettings);

const goal = ref('');
watch(settings, (s) => (goal.value = s?.readingGoal || ''), { immediate: true });
function saveGoal() {
  const value = goal.value === '' ? null : Number(goal.value);
  if (value !== (settings.value?.readingGoal ?? null)) patchSettings({ readingGoal: value });
}

const setFade = (value) => (fade.value = value);

const calibre = computed(() => {
  const c = settings.value?.calibre;
  if (!c) return {};
  if (!c.configured) return { state: 'off', value: t('settings.off') };
  if (!c.last) return { state: 'off', value: t('settings.never') };
  if (!c.last.ok) return { state: 'error', value: t('settings.failed') };
  const time = new Date(c.last.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return { state: 'ok', value: `${relativeDay(c.last.at)}, ${time}` };
});

const reader = computed(() => {
  const r = settings.value?.reader;
  if (!r) return {};
  if (!r.configured) return { state: 'off', value: t('settings.off') };
  const n = r.books.length;
  return { state: 'ok', value: n === 1 ? t('reader.settingsOne') : n ? t('reader.settingsMany', { n }) : t('reader.settingsReady') };
});
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup title="Regal">
        <SettingsRow icon="goal" :label="t('settings.goal')" :hint="t('settings.goalShort')">
          <input v-model="goal" type="number" inputmode="numeric" min="0" max="1000" :aria-label="t('settings.goal')" @change="saveGoal" @keydown.enter="$event.target.blur()" />
        </SettingsRow>
        <SettingsRow icon="eye" :label="t('account.fade')" :hint="t('account.fadeDevice')" stack>
          <div class="segmented" role="radiogroup" :aria-label="t('account.fade')">
            <button v-for="value in FADES" :key="value" type="button" role="radio" :class="{ active: fade === value }" :aria-checked="fade === value" @click="setFade(value)">
              {{ t(`settings.fades.${value}`) }}
            </button>
          </div>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup :title="t('account.connections')">
        <SettingsRow icon="sync" :label="t('settings.calibre')" v-bind="calibre" to="/settings/calibre" />
        <SettingsRow icon="book-open" :label="t('reader.title')" v-bind="reader" to="/settings/reader" />
        <SettingsRow
          icon="search" :label="t('settings.catalogs')" :value="t('settings.catalogSources')"
          :state="settings ? (settings.google ? 'ok' : 'warn') : undefined" to="/settings/catalogs"
        />
        <SettingsRow icon="user" label="Contacts" :hint="t('settings.peopleShort')" :state="people ? 'ok' : 'off'" :value="people ? t('settings.linked') : t('settings.off')" />
      </SettingsGroup>

      <GeneralSettings>
        <SettingsRow icon="upload" :label="t('import.title')" :hint="t('import.short')" to="/settings/import" />
        <SettingsRow icon="download" :label="t('settings.export')" :hint="t('settings.exportShort')" href="/api/export.json" download />
        <RestoreRow app="regal" :what="(b) => t('settings.restoreWhat', { n: b.books?.length ?? 0 })" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
