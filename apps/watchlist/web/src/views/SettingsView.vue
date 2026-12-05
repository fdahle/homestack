<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { compareText, countryName, errorText, fade, FADES, lastMode, PATHS, replaceServerSettings, serverSettings, showToast } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import RestoreRow from '../kit/components/RestoreRow.vue';
import { people } from '../people.js';

// The settings as a list; TMDB, your streaming services and the import open as pages, beside the list on a computer
const settings = ref(null);
const regions = ref([]);
const setFade = (value) => (fade.value = value);

onMounted(async () => {
  try {
    settings.value = await serverSettings();
  } catch {
    // shown as unknown
  }
  if (!settings.value?.tmdb) return;
  try {
    regions.value = (await api('/tmdb/regions')).regions;
  } catch {
    // the menu then only has the current country
  }
});

// The countries TMDB has streaming offers for, by name; the current one is always there
const regionChoices = computed(() => {
  const current = settings.value?.region;
  const codes = current && !regions.value.includes(current) ? [current, ...regions.value] : regions.value.length ? regions.value : [current].filter(Boolean);
  return codes.map((code) => ({ code, name: countryName(code) })).sort((a, b) => compareText(a.name, b.name));
});

async function setHideSpoilers(input) {
  if (!(await saveSettings({ hideSpoilers: input.checked }))) input.checked = settings.value.hideSpoilers;
}

async function saveSettings(body) {
  try {
    const next = await api('/settings', { method: 'PATCH', body });
    replaceServerSettings(next);
    settings.value = next;
    showToast(t('saved'));
    return true;
  } catch (err) {
    showToast(errorText(err));
    return false;
  }
}

const services = computed(() => {
  const n = settings.value?.myProviders?.length || 0;
  return n ? String(n) : t('settings.servicesAll');
});

const tmdb = computed(() => {
  if (!settings.value) return {};
  return settings.value.tmdb ? { state: 'ok', value: 'TMDB' } : { state: 'off', value: t('settings.off') };
});
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page :back="PATHS[lastMode].library" />
    <main>
      <SettingsGroup title="Watchlist">
        <SettingsRow icon="eye" :label="t('account.fade')" :hint="t('account.fadeDevice')" stack>
          <div class="segmented" role="radiogroup" :aria-label="t('account.fade')">
            <button v-for="value in FADES" :key="value" type="button" role="radio" :class="{ active: fade === value }" :aria-checked="fade === value" @click="setFade(value)">
              {{ t(`settings.fades.${value}`) }}
            </button>
          </div>
        </SettingsRow>
        <SettingsRow v-if="settings" icon="info" :label="t('settings.hideSpoilers')" :hint="t('settings.spoilersShort')">
          <input type="checkbox" :checked="settings.hideSpoilers" :aria-label="t('settings.hideSpoilers')" @change="setHideSpoilers($event.target)" />
        </SettingsRow>
        <SettingsRow v-if="settings?.tmdb" icon="play" :label="t('settings.region')" :hint="t('settings.regionShort')">
          <select :value="settings.region" :aria-label="t('settings.region')" @change="saveSettings({ region: $event.target.value })">
            <option v-for="r in regionChoices" :key="r.code" :value="r.code">{{ r.name }}</option>
          </select>
        </SettingsRow>
        <SettingsRow v-if="settings?.tmdb" icon="bookmark" :label="t('settings.services')" :hint="t('settings.servicesShort')" :value="services" to="/einstellungen/dienste" />
      </SettingsGroup>

      <SettingsGroup :title="t('account.connections')">
        <SettingsRow icon="search" :label="t('settings.tmdb')" v-bind="tmdb" to="/einstellungen/tmdb" />
        <SettingsRow icon="user" label="Contacts" :hint="t('settings.peopleShort')" :state="people ? 'ok' : 'off'" :value="people ? t('settings.linked') : t('settings.off')" />
      </SettingsGroup>

      <GeneralSettings account="/einstellungen/konto">
        <SettingsRow icon="upload" :label="t('import.title')" :hint="t('settings.importShort')" to="/einstellungen/import" />
        <SettingsRow icon="download" :label="t('settings.export')" :hint="t('settings.exportShort')" href="/api/export.json" download />
        <RestoreRow app="watchlist" :what="(b) => t('settings.restoreWhat', { films: b.films?.length ?? 0, series: b.series?.length ?? 0 })" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
