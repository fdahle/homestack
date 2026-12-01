<script setup>
import { ref } from 'vue'
import { t } from '../../i18n.js'
import { loadSettings, saveSettings } from '../../utils/settings.js'
import TopBar from '../../kit/components/TopBar.vue'

// Which service plans the trip routes: OSRM, or OpenRouteService with a key (hiking trails too)
const key = ref(loadSettings().orsApiKey ?? '')
const save = () => saveSettings({ orsApiKey: key.value.trim() })
</script>

<template>
  <TopBar :title="t('settings.routing')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.routingHint') }}</p>
      <label>
        <span>{{ t('settings.routingKey') }}</span>
        <input v-model="key" type="text" autocomplete="off" spellcheck="false" :placeholder="t('settings.routingKeyPlaceholder')" @change="save" />
      </label>
    </section>
  </main>
</template>
