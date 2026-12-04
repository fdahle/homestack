<script setup>
import { t } from '../i18n.js';
import { STATUS_ICONS, yearOf } from '../util.js';
import GameCover from './GameCover.vue';
import Icon from '../kit/components/Icon.vue';
import StarRating from '../kit/components/StarRating.vue';

// A game in the library grid: cover with its status, name, rating or year.
// dlc: how many DLC sit with it (they open from its page); note: a line instead of the year
defineProps({ game: { type: Object, required: true }, hideStatus: Boolean, selected: Boolean, dlc: { type: Number, default: 0 }, note: { type: String, default: '' } });
</script>

<template>
  <RouterLink :to="`/game/${game.id}`" class="tile" :class="[`st-${game.status}`, { selected }]">
    <div class="tile-cover">
      <GameCover :game="game" />
      <span v-if="!hideStatus" class="status-pin" :title="t(`status.${game.status}`)"><Icon :name="STATUS_ICONS[game.status]" /></span>
      <span v-if="dlc" class="dlc-pin">{{ t('library.dlcCount', { n: dlc }) }}</span>
    </div>
    <strong class="tile-name">{{ game.name }}</strong>
    <small v-if="note" class="muted">{{ note }}</small>
    <StarRating v-else-if="game.rating" :model-value="game.rating" readonly small />
    <small v-else class="muted">{{ yearOf(game.release_date) || '' }}</small>
  </RouterLink>
</template>
