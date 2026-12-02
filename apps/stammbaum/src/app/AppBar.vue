<script setup lang="ts">
// The bar above every page on a phone or a tablet: the family's name, back, the search, and at
// the top right the gear and the other homestack apps (the kit's HeaderCorner). On a computer
// there is no such bar: the search, the gear and the apps are in the bar across the top (App.vue).
// Who is looking is changed in the settings.
import { computed, nextTick, ref } from 'vue';
import { t } from '../i18n';
import { navigate } from '../ui/back';
import HeaderCorner from '../kit/components/HeaderCorner.vue';
import SearchBox from './SearchBox.vue';
import SIcon from './SIcon.vue';
import { familyTitle, state } from './store';

const props = defineProps<{ back: boolean; settingsOpen: boolean }>();

/** Read inside every computed: a save or a language draws the bar again. */
const words = computed(() => (state.version, t()));
const title = computed(() => (state.version, familyTitle()));

/** On a phone the field lives under the bar and is opened by the search icon. */
const searching = ref(false);
const box = ref<InstanceType<typeof SearchBox>>();

function toggleSearch(): void {
  searching.value = !searching.value;
  if (searching.value) void nextTick(() => box.value?.focus());
}
</script>

<template>
  <header class="app-bar" :class="{ 'is-searching': searching }">
    <a href="#/" class="btn btn-ghost brand">
      <span class="crest"><SIcon name="tree" /></span>
      <span class="family-title">{{ title }}</span>
    </a>

    <div class="app-actions">
      <button
        v-if="props.back"
        type="button"
        class="btn btn-ghost btn-circle"
        :title="words.back"
        :aria-label="words.back"
        @click="navigate('#/')"
      >
        <SIcon name="back" />
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-circle search-toggle"
        :aria-pressed="searching"
        :title="words.search"
        :aria-label="words.search"
        @click="toggleSearch"
      >
        <SIcon name="search" />
      </button>
      <HeaderCorner href="#/settings" :active="props.settingsOpen" />
    </div>

    <SearchBox ref="box" @done="searching = false" />
  </header>
</template>
