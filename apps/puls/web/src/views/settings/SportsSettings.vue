<script setup>
import { t } from '../../i18n.js';
import { deleteSport, sessionCount, sports, updateSport } from '../../store/puls.js';
import { SPORT_EMOJIS } from '../../lib/training.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// The sports: emoji and name; one without sessions can go
// The emoji choices, with a sport's own one first if it isn't among them
const emojisFor = (sport) => (sport.icon && !SPORT_EMOJIS.includes(sport.icon) ? [sport.icon, ...SPORT_EMOJIS] : SPORT_EMOJIS);

function renameSport(sport, value) {
  const name = value.trim().slice(0, 200);
  if (name && name !== sport.name) updateSport(sport.id, { name });
}
</script>

<template>
  <TopBar :title="t('settings.sports')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.sportsHow') }}</p>
      <ul v-if="sports.length" class="sport-list">
        <li v-for="s in sports" :key="s.id">
          <select class="emoji-select" :value="s.icon" :aria-label="t('sport.icon')" @change="updateSport(s.id, { icon: $event.target.value })">
            <option v-for="e in emojisFor(s)" :key="e" :value="e">{{ e }}</option>
          </select>
          <input :value="s.name" :aria-label="t('sport.name')" maxlength="200" @change="renameSport(s, $event.target.value)" />
          <span class="muted small sport-count">{{ sessionCount(s.id) === 1 ? t('training.one') : t('training.many', { n: sessionCount(s.id) }) }}</span>
          <button
            type="button" class="icon-btn small-btn" :disabled="sessionCount(s.id) > 0"
            :aria-label="t('sport.delete')" :title="sessionCount(s.id) ? t('sport.inUse') : t('sport.delete')" @click="deleteSport(s.id)"
          ><Icon name="trash" /></button>
        </li>
      </ul>
      <p v-else class="muted small">{{ t('settings.noSports') }}</p>
    </section>
  </main>
</template>
