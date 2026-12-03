<script setup lang="ts">
// The photo bubble on its own — shared by every page. Size comes from CSS. With `zoom` (what a
// screen reader says for it), a button that opens the photos — the person page's portrait —
// looking like the bubble it holds.
import { photoUrl } from '../data';
import type { Person } from '../parser/types';
import { avatarHue, initials } from '../ui/format';

defineProps<{ person: Person; zoom?: string | undefined }>();
defineEmits<{ open: [] }>();
</script>

<template>
  <button
    v-if="zoom"
    type="button"
    class="bubble-html is-zoomable"
    :style="{ '--avatar-h': String(avatarHue(person.id)) }"
    data-focus="portrait"
    :aria-label="zoom"
    @click="$emit('open')"
  >
    <img v-if="photoUrl(person)" :src="photoUrl(person)" :alt="person.name" loading="lazy" />
    <span v-else class="bubble-initials-html">{{ initials(person) }}</span>
  </button>
  <span v-else class="bubble-html" :style="{ '--avatar-h': String(avatarHue(person.id)) }">
    <img v-if="photoUrl(person)" :src="photoUrl(person)" :alt="person.name" loading="lazy" />
    <span v-else class="bubble-initials-html">{{ initials(person) }}</span>
  </span>
</template>
