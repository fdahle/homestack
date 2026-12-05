<script setup>
import { computed, onMounted } from 'vue'
import { lang, t } from '../../i18n.js'
import { useStammtisch } from '../../composables/useStammtisch.js'
import TopBar from '../../kit/components/TopBar.vue'
import Icon from '../../kit/components/Icon.vue'

// Contacts from Contacts (Stammtisch before): how the last run went, and a run now; without the link to Contacts
// (two lines in the server's .env), how to set it up
const stammtisch = useStammtisch()
onMounted(stammtisch.load)

const last = computed(() => stammtisch.last.value)
const when = computed(() => {
  const at = last.value?.finished_at
  return at ? new Date(at).toLocaleString(lang.value, { dateStyle: 'medium', timeStyle: 'short' }) : ''
})
const counts = computed(() => {
  const l = last.value
  if (!l) return []
  const n = { added: l.added.length, linked: l.linked.length, moved: l.moved.length, renamed: l.renamed.length, unchanged: l.unchanged, gone: l.gone.length, not_found: l.not_found.length, errors: l.errors.length }
  return Object.entries(n).map(([key, value]) => ({ key, n: value, label: t(`settings.counts.${key}`) }))
})
</script>

<template>
  <TopBar title="Contacts" back="/settings" />
  <main>
    <section v-if="stammtisch.status.value && !stammtisch.enabled.value" class="card form">
      <p class="muted small">{{ t('settings.stammtischSetup') }}</p>
    </section>
    <section v-else-if="stammtisch.enabled.value" class="card form">
      <p class="muted small">{{ t('settings.stammtischHint', { n: stammtisch.status.value?.every_hours ?? '?' }) }}</p>
      <div class="row-buttons">
        <button class="btn small" :disabled="stammtisch.syncing.value" @click="stammtisch.syncNow()"><Icon name="sync" />{{ stammtisch.syncing.value ? t('settings.syncing') : t('settings.syncNow') }}</button>
        <span class="muted small">{{ last ? t('settings.lastSync', { when }) : t('settings.notYet') }}</span>
      </div>
      <p v-if="stammtisch.syncError.value" class="error small">{{ stammtisch.syncError.value }}</p>
      <template v-if="last">
        <ul class="counts">
          <li v-for="c in counts" :key="c.key" :class="{ zero: !c.n }"><strong>{{ c.n }}</strong> {{ c.label }}</li>
        </ul>
        <p v-if="last.gone.length" class="info warn-box">{{ t('settings.gone', { names: last.gone.join(', ') }) }}</p>
        <div v-if="last.not_found.length" class="info warn-box found">
          {{ t('settings.notFound') }}
          <ul><li v-for="f in last.not_found" :key="f.name">{{ f.name }} — {{ f.address }}</li></ul>
        </div>
        <ul v-if="last.errors.length" class="error small">
          <li v-for="(e, i) in last.errors" :key="i">{{ e }}</li>
        </ul>
      </template>
    </section>
  </main>
</template>

<style scoped>
.counts { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 0; padding: 0; list-style: none; font-size: 0.9rem; }
.counts .zero { color: var(--muted); }
.warn-box { margin: 0; }
.found { display: block; }
.found ul { margin: 4px 0 0; padding-left: 18px; }
</style>
