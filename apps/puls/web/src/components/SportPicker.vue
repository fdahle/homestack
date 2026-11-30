<script setup>
import { computed, nextTick, ref } from 'vue';
import { t } from '../i18n.js';
import { SPORT_EMOJIS, SPORT_IDEAS } from '../lib/training.js';
import { addSport, sports } from '../store/puls.js';
import Icon from '../kit/components/Icon.vue';

// Your sports as one-tap chips (most used lately first) and "Neue Sportart" to make one on the
// spot. While the list is empty, a few ideas to start with. Emits pick(sportId).
const props = defineProps({ selected: { type: String, default: null } });
const emit = defineEmits(['pick']);

const creating = ref(false);
const name = ref('');
const icon = ref(SPORT_EMOJIS[0]);
const nameInput = ref(null);

// Ideas you don't have yet, only while you have few sports
const ideas = computed(() => {
  if (sports.value.length >= 3) return [];
  const have = new Set(sports.value.map((s) => s.name.toLowerCase()));
  return SPORT_IDEAS.filter(([n]) => !have.has(n.toLowerCase())).slice(0, 8 - sports.value.length * 2);
});

async function open() {
  creating.value = true;
  await nextTick();
  nameInput.value?.focus();
}

function create(n = name.value, i = icon.value) {
  const sport = addSport(n, i);
  if (!sport) return;
  creating.value = false;
  name.value = '';
  icon.value = SPORT_EMOJIS[0];
  emit('pick', sport.id);
}
</script>

<template>
  <div class="sport-picker">
    <div class="sport-chips">
      <button
        v-for="s in sports" :key="s.id" type="button" class="chip sport-chip" :class="{ active: props.selected === s.id }"
        :aria-pressed="props.selected === s.id" @click="emit('pick', s.id)"
      ><span class="emoji" aria-hidden="true">{{ s.icon || '🏅' }}</span>{{ s.name }}</button>
      <button
        v-for="[n, i] in ideas" :key="n" type="button" class="chip sport-chip idea"
        :title="t('sport.ideaHint')" @click="create(n, i)"
      ><span class="emoji" aria-hidden="true">{{ i }}</span>{{ n }}</button>
      <button v-if="!creating" type="button" class="chip sport-chip new" @click="open"><Icon name="plus" />{{ t('sport.new') }}</button>
    </div>

    <form v-if="creating" class="sport-new" @submit.prevent="create()">
      <div class="emoji-grid" role="radiogroup" :aria-label="t('sport.icon')">
        <button
          v-for="e in SPORT_EMOJIS" :key="e" type="button" role="radio" :aria-checked="icon === e"
          :class="{ active: icon === e }" @click="icon = e"
        >{{ e }}</button>
      </div>
      <div class="sport-new-line">
        <span class="emoji big" aria-hidden="true">{{ icon }}</span>
        <input ref="nameInput" v-model="name" :placeholder="t('sport.namePlaceholder')" :aria-label="t('sport.name')" maxlength="200" enterkeyhint="done" />
        <button class="btn primary small" :disabled="!name.trim()">{{ t('sport.add') }}</button>
        <button type="button" class="icon-btn" :aria-label="t('close')" @click="creating = false"><Icon name="close" /></button>
      </div>
    </form>
  </div>
</template>
