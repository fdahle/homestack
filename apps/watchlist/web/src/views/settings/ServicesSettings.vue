<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from '../../api.js';
import { t } from '../../i18n.js';
import { errorText, replaceServerSettings, serverSettings, showToast, tmdbImage } from '../../util.js';
import TopBar from '../../kit/components/TopBar.vue';

// Your streaming services: the library can show only what they have (subscription or free), and so
// can the film picker. The choice is from the services your titles are on, as TMDB last told.
const settings = ref(null);
onMounted(async () => {
  try {
    settings.value = await serverSettings();
  } catch (err) {
    showToast(errorText(err));
  }
});

// The ones to choose from; a chosen one no title is on any more (another country) stays, to take away
const choices = computed(() => {
  const list = settings.value?.availableProviders || [];
  const gone = (settings.value?.myProviders || []).filter((name) => !list.some((p) => p.name === name)).map((name) => ({ name, logo: null, count: 0 }));
  return [...list, ...gone];
});
const chosen = (name) => settings.value.myProviders.includes(name);

async function toggle(name, on) {
  const mine = on ? [...settings.value.myProviders, name] : settings.value.myProviders.filter((n) => n !== name);
  try {
    const next = await api('/settings', { method: 'PATCH', body: { myProviders: mine } });
    replaceServerSettings(next);
    settings.value = next;
  } catch (err) {
    showToast(errorText(err));
  }
}
</script>

<template>
  <TopBar :title="t('settings.services')" back="/einstellungen" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.servicesHint') }}</p>
      <p v-if="!settings" class="muted center">…</p>
      <p v-else-if="!choices.length" class="muted small">{{ t('settings.servicesNone') }}</p>
      <ul v-else class="service-list">
        <li v-for="p in choices" :key="p.name">
          <label class="check-label">
            <input type="checkbox" :checked="chosen(p.name)" @change="toggle(p.name, $event.target.checked)" />
            <img v-if="p.logo" :src="tmdbImage(p.logo, 'w92')" alt="" width="28" height="28" loading="lazy" @error="$event.target.remove()" />
            <span class="grow">{{ p.name }}</span>
            <small v-if="p.count" class="muted">{{ t('settings.servicesCount', { n: p.count }) }}</small>
          </label>
        </li>
      </ul>
    </section>
  </main>
</template>
