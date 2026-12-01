<!-- Copied from kit/web/components/AppShell.vue by kit/sync.mjs. Change it there, not here. -->
<script setup>
import { computed, onBeforeUnmount, onMounted, provide, watch } from 'vue';
import { useRoute } from 'vue-router';
import { session } from '../api.js';
import { lang, t } from '../i18n.js';
import { toast } from '../util.js';
import '../theme.js'; // light, dark or auto, and the status bar's colour
import Icon from './Icon.vue';
import HeaderCorner from './HeaderCorner.vue';

// The frame of every app: the pages, the navigation (tabs at the bottom on the phone,
// a bar across the top on a computer) and the toast.
// tabs: [{ to, name, icon, label, also: [other route names that light this tab up] }]
// extras: like tabs, only on a computer, at the right end of the bar (on the phone they live in a page's top bar).
// The one named 'settings' is the gear at the top right instead, with the other homestack apps
// after it (HeaderCorner): at the end of the bar on a computer, and at the end of the top bar
// of every page the navigation leads to (TopBar) on the phone — and on a computer too with
// nav="side", which has no bar across the top.
// Slot "sidebar": shown next to the app's name on a computer (a mode switch, for example).
// Slot "after": after the tabs on a computer (Notizbuch's labels, To-do's lists in the sidebar).
// nav: 'top' (a bar across the top on a computer) or 'side' (a sidebar instead).
const props = defineProps({
  name: { type: String, required: true },
  tabs: { type: Array, required: true },
  extras: { type: Array, default: () => [] },
  nav: { type: String, default: 'top' },
});

const route = useRoute();
const showNav = computed(() => session.user && !route.meta.public);

watch(() => session.user?.lang, (value) => {
  if (value) {
    lang.value = value;
    document.documentElement.lang = value;
  }
}, { immediate: true });

// For TopBar: where the gear leads, and whether the bar across the top has it already
const settingsTab = computed(() => props.extras.find((tab) => tab.name === 'settings') || null);
const otherExtras = computed(() => props.extras.filter((tab) => tab.name !== 'settings'));
provide('appShell', { settings: settingsTab, nav: props.nav });

const isActive = (tab) => route.name === tab.name || tab.also?.includes(route.name) || route.matched.some((m) => m.name === tab.name);

// A page stays the same component while only its entry beside it changes (SplitView)
const viewKey = computed(() => (route.matched.length > 1 ? route.matched[0].path : route.path));

// A search field that still has the focus when the app goes to the background would bring the
// phone's keyboard back up the next time the app is opened
function blurSearch() {
  if (document.visibilityState === 'hidden' && document.activeElement?.matches?.('input[type="search"]')) document.activeElement.blur();
}
onMounted(() => document.addEventListener('visibilitychange', blurSearch));
onBeforeUnmount(() => document.removeEventListener('visibilitychange', blurSearch));

function runToastAction() {
  toast.action?.run();
  toast.text = '';
  toast.action = null;
}
</script>

<template>
  <div :class="{ 'has-nav': showNav, 'nav-top': props.nav === 'top' }">
    <RouterView v-slot="{ Component }">
      <component :is="Component" :key="viewKey" />
    </RouterView>

    <nav v-if="showNav" class="app-nav" :aria-label="t('nav.label')">
      <RouterLink :to="tabs[0].to" class="brand"><img src="/icon.svg" alt="" width="30" height="30" />{{ props.name }}</RouterLink>
      <div class="nav-slot"><slot name="sidebar" /></div>
      <RouterLink v-for="tab in tabs" :key="tab.name" :to="tab.to" :class="{ active: isActive(tab) }">
        <Icon :name="tab.icon" />
        <span>{{ tab.label }}</span>
      </RouterLink>
      <div class="nav-after"><slot name="after" /></div>
      <span class="nav-spacer"></span>
      <RouterLink v-for="tab in otherExtras" :key="tab.name" :to="tab.to" class="nav-extra" :class="{ active: isActive(tab) }">
        <Icon :name="tab.icon" />
        <span>{{ tab.label }}</span>
      </RouterLink>
      <HeaderCorner v-if="props.nav === 'top' && settingsTab" class="nav-extra nav-corner" :to="settingsTab.to" :active="isActive(settingsTab)" />
    </nav>

    <div v-if="toast.text" class="toast" role="status">
      <span>{{ toast.text }}</span>
      <button v-if="toast.action" class="link-btn" @click="runToastAction">{{ toast.action.label }}</button>
    </div>
  </div>
</template>
