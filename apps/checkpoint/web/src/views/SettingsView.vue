<script setup>
import { computed, onMounted } from 'vue';
import { t } from '../i18n.js';
import { fade, FADES, relativeDay } from '../util.js';
import { loadSettings, settings } from '../settings.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import RestoreRow from '../kit/components/RestoreRow.vue';

// The settings as a list; IGDB and Steam open as a page, beside the list on a computer
onMounted(loadSettings);
const setFade = (value) => (fade.value = value);

const igdb = computed(() => {
  const on = settings.value?.igdb;
  if (on == null) return {};
  return on ? { state: 'ok', value: 'IGDB' } : { state: 'off', value: t('settings.off') };
});

// Contacts, for "played with" and "recommended by" (CONTACTS_URL or HOMESTACK_LINK_SECRET)
const people = computed(() => {
  const on = settings.value?.people;
  if (on == null) return {};
  return on ? { state: 'ok', value: t('settings.linked') } : { state: 'off', value: t('settings.off') };
});

const steam = computed(() => {
  const s = settings.value?.steam;
  if (!s) return {};
  if (!s.configured) return { state: 'off', value: t('settings.off') };
  if (!s.last) return { state: 'off', value: t('settings.never') };
  if (!s.last.ok) return { state: 'error', value: t('settings.failed') };
  return { state: 'ok', value: s.waiting ? t('settings.steamWaiting', { n: s.waiting }) : relativeDay(s.last.at) };
});
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup title="Checkpoint">
        <SettingsRow icon="eye" :label="t('account.fade')" :hint="t('account.fadeDevice')" stack>
          <div class="segmented" role="radiogroup" :aria-label="t('account.fade')">
            <button v-for="value in FADES" :key="value" type="button" role="radio" :class="{ active: fade === value }" :aria-checked="fade === value" @click="setFade(value)">
              {{ t(`settings.fades.${value}`) }}
            </button>
          </div>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup :title="t('account.connections')">
        <SettingsRow icon="search" :label="t('settings.igdb')" v-bind="igdb" to="/settings/igdb" />
        <SettingsRow icon="download" :label="t('steam.title')" v-bind="steam" to="/settings/steam" />
        <SettingsRow icon="user" label="Contacts" :hint="t('settings.peopleHint')" v-bind="people" />
      </SettingsGroup>

      <GeneralSettings>
        <SettingsRow icon="download" :label="t('settings.export')" :hint="t('settings.exportShort')" href="/api/export.json" download />
        <RestoreRow app="checkpoint" :what="(b) => t('settings.restoreWhat', { n: b.games?.length ?? 0 })" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
