<script setup>
import { computed, onMounted } from 'vue';
import { t } from '../i18n.js';
import { fade, FADES } from '../util.js';
import { loadSystem, system } from '../settings.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import RestoreRow from '../kit/components/RestoreRow.vue';

// The settings as a list; the data sources open as a page, beside the list on a computer
onMounted(loadSystem);
const setFade = (value) => (fade.value = value);

// GCD always; all set up when Comic Vine has its key and GCD an account
const sources = computed(() => {
  const s = system.value;
  if (!s) return {};
  const names = s.comicvine.enabled ? 'GCD, Comic Vine' : 'GCD';
  return { state: s.comicvine.enabled && s.gcd.account && !s.gcd.cooldownUntil ? 'ok' : 'warn', value: names };
});
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup title="Stapel">
        <SettingsRow icon="eye" :label="t('account.fade')" :hint="t('account.fadeDevice')" stack>
          <div class="segmented" role="radiogroup" :aria-label="t('account.fade')">
            <button v-for="value in FADES" :key="value" type="button" role="radio" :class="{ active: fade === value }" :aria-checked="fade === value" @click="setFade(value)">
              {{ t(`settings.fades.${value}`) }}
            </button>
          </div>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup :title="t('account.connections')">
        <SettingsRow icon="search" :label="t('settings.gcd')" v-bind="sources" to="/settings/sources" />
      </SettingsGroup>

      <GeneralSettings>
        <SettingsRow icon="download" :label="t('settings.export')" :hint="t('settings.exportHint')">
          <a class="btn small" href="/api/export.csv" download>CSV</a>
          <a class="btn small" href="/api/export.json" download>JSON</a>
        </SettingsRow>
        <RestoreRow app="stapel" :hint="t('settings.restoreHint')" :what="(b) => t('settings.restoreWhat', { n: b.items?.length ?? 0, s: b.series?.length ?? new Set((b.items || []).map((i) => i.series)).size })" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
