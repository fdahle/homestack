<script setup>
import { computed, ref } from 'vue'
import { t } from '../../i18n.js'
import { currentSettings, DEFAULT_EXCLUDED, DEFAULT_RADIUS, saveSettings } from '../../utils/settings.js'
import TopBar from '../../kit/components/TopBar.vue'
import Icon from '../../kit/components/Icon.vue'

// A click on the map lists the places around it: how far to look, and which kinds to leave out
const RADII = [25, 50, 100, 200]
const radius = computed(() => currentSettings.value.poiRadius ?? DEFAULT_RADIUS)
const excluded = computed(() => currentSettings.value.excludedAmenities ?? DEFAULT_EXCLUDED)
const newTag = ref('')

function add() {
  const tag = newTag.value.trim().toLowerCase().replace(/\s+/g, '_')
  if (tag && !excluded.value.includes(tag)) saveSettings({ excludedAmenities: [...excluded.value, tag] })
  newTag.value = ''
}
const remove = (tag) => saveSettings({ excludedAmenities: excluded.value.filter((x) => x !== tag) })
</script>

<template>
  <TopBar :title="t('settings.nearby')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.nearbyHint') }}</p>
      <div>
        <span class="field-label">{{ t('settings.radius') }}</span>
        <div class="segmented" role="radiogroup" :aria-label="t('settings.radius')">
          <button v-for="r in RADII" :key="r" type="button" role="radio" :class="{ active: radius === r }" :aria-checked="radius === r" @click="saveSettings({ poiRadius: r })">{{ r }} m</button>
        </div>
      </div>
      <div>
        <span class="field-label">{{ t('settings.excluded') }}</span>
        <p class="muted small">{{ t('settings.excludedHint') }}</p>
        <div class="tags">
          <span v-for="tag in excluded" :key="tag" class="tag">
            {{ tag }}
            <button type="button" class="link-btn" :aria-label="t('settings.remove', { name: tag })" @click="remove(tag)"><Icon name="close" /></button>
          </span>
          <span v-if="!excluded.length" class="muted small">{{ t('settings.excludedNone') }}</span>
        </div>
      </div>
      <form class="add" @submit.prevent="add">
        <input v-model="newTag" :aria-label="t('settings.excludedAdd')" :placeholder="t('settings.excludedAdd')" />
        <button class="btn small" :disabled="!newTag.trim()">{{ t('settings.add') }}</button>
      </form>
    </section>
  </main>
</template>

<style scoped>
.tag { font-family: ui-monospace, monospace; font-weight: 500; }
.tag .link-btn { display: inline-flex; padding: 0; color: var(--muted); }
.tag .link-btn .icon { width: 13px; height: 13px; }
.form > form.add { flex-direction: row; gap: 8px; }
.add input { flex: 1; min-width: 0; }
</style>
