<!-- Copied from kit/web/components/HeaderCorner.vue by kit/sync.mjs. Change it there, not here. -->
<script setup>
import { t } from '../i18n.js';
import Icon from './Icon.vue';
import AppSwitcher from './AppSwitcher.vue';

// The right end of every app's header, the same everywhere: the gear for the settings, then
// the other apps (AppSwitcher, only when the server lists some) as the last icon. TopBar puts
// it on the pages the navigation leads to, AppShell into the bar on a computer; apps with a
// header of their own (Notizbuch's notes, Fernweh's map, Stammbaum) put it there.
// The settings: a route (`to`), a plain link (`href`), or neither: then it emits `settings`
// (Fernweh's settings are a dialog). `active` while the settings are open.
const props = defineProps({ to: [String, Object], href: String, active: Boolean });
const emit = defineEmits(['settings']);
</script>

<template>
  <div class="header-corner">
    <RouterLink v-if="props.to" :to="props.to" class="corner-btn" :class="{ active: props.active }" :aria-label="t('nav.settings')" :title="t('nav.settings')" :aria-current="props.active ? 'page' : undefined">
      <Icon name="gear" />
    </RouterLink>
    <a v-else-if="props.href" :href="props.href" class="corner-btn" :class="{ active: props.active }" :aria-label="t('nav.settings')" :title="t('nav.settings')" :aria-current="props.active ? 'page' : undefined">
      <Icon name="gear" />
    </a>
    <button v-else type="button" class="corner-btn" :aria-label="t('nav.settings')" :title="t('nav.settings')" @click="emit('settings')">
      <Icon name="gear" />
    </button>
    <AppSwitcher menu />
  </div>
</template>
