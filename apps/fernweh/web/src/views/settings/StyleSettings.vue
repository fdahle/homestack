<script setup>
import { computed, inject } from 'vue'
import { t } from '../../i18n.js'
import { currentSettings, saveSettings } from '../../utils/settings.js'
import { TILES, validTileKey } from '../../utils/mapStyle.js'
import TopBar from '../../kit/components/TopBar.vue'

// The map's look: one of the tile layers, each shown by a piece of it. Changes the map at once.
const map = inject('fernwehMap')
const OPTIONS = Object.entries(TILES).map(([key, tile]) => ({ key, ...tile }))
const current = computed(() => validTileKey(currentSettings.value.tile))

function choose(key) {
  saveSettings({ tile: key })
  map.setTile(key)
}
</script>

<template>
  <TopBar :title="t('settings.style')" back="/settings" />
  <main>
    <div class="tiles" role="radiogroup" :aria-label="t('settings.style')">
      <button v-for="tile in OPTIONS" :key="tile.key" type="button" role="radio" class="tile-option" :class="{ active: current === tile.key }" :aria-checked="current === tile.key" @click="choose(tile.key)">
        <img :src="tile.thumb" alt="" loading="lazy" @error="(e) => (e.target.style.visibility = 'hidden')" />
        <span>{{ tile.label }}</span>
      </button>
    </div>
  </main>
</template>

<style scoped>
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 12px; }
.tile-option { display: flex; flex-direction: column; gap: 6px; padding: 6px; border: 2px solid var(--line); border-radius: var(--radius); background: var(--surface); color: var(--text); font-weight: 550; cursor: pointer; }
.tile-option img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: calc(var(--radius) - 6px); background: var(--line); }
.tile-option:hover { border-color: color-mix(in srgb, var(--text) 25%, var(--line)); }
.tile-option.active { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
</style>
