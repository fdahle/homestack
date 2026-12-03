<!-- Copied from kit/web/components/GeneralSettings.vue by kit/sync.mjs. Change it there, not here. -->
<script setup>
import { computed } from 'vue';
import { session } from '../api.js';
import { t } from '../i18n.js';
import { applyTheme, theme, THEMES } from '../theme.js';
import SettingsGroup from './SettingsGroup.vue';
import SettingsRow from './SettingsRow.vue';

// The last group of every app's settings: light or dark (this device), the app's own rows in the
// slot (export, import, this device's copy), then the account, which opens AccountPage
// (the app routes it as the settings' child `account`). account: false leaves it out (Stammbaum
// has no account of its own: the server's login decides).
const props = defineProps({ account: { type: [String, Boolean], default: '/settings/account' } });
const LANGS = { de: 'Deutsch', en: 'English' };
const who = computed(() => [session.user?.display_name || session.user?.username, LANGS[session.user?.lang]].filter(Boolean).join(' · '));
</script>

<template>
  <SettingsGroup :title="t('account.general')">
    <SettingsRow icon="theme" :label="t('account.theme')" :hint="t('account.fadeDevice')" stack>
      <div class="segmented" role="radiogroup" :aria-label="t('account.theme')">
        <button v-for="value in THEMES" :key="value" type="button" role="radio" :class="{ active: theme === value }" :aria-checked="theme === value" @click="applyTheme(value)">
          {{ t(`account.themes.${value}`) }}
        </button>
      </div>
    </SettingsRow>
    <slot />
    <SettingsRow v-if="session.user && props.account" icon="user" :label="t('account.title')" :value="who" :to="props.account" />
  </SettingsGroup>
</template>
