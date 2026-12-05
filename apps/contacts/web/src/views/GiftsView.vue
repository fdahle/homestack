<script setup>
// All gift ideas in one list, the next birthday first: what to get whom, without opening
// everyone's page. Given away or edited on the person's page; "Verschenkt" works here too.
import { computed, onMounted, ref } from 'vue';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { errorText, formatDate, isoDate, relativeDay, showToast } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import Avatar from '../components/Avatar.vue';

const ideas = ref(null);
const error = ref('');
const today = isoDate();

onMounted(async () => {
  try {
    ideas.value = await api('/gifts');
  } catch (err) {
    error.value = errorText(err);
  }
});

// One group per person, in the order the server gives (the soonest birthday first)
const groups = computed(() => {
  const out = new Map();
  for (const g of ideas.value || []) {
    if (!out.has(g.friend.id)) out.set(g.friend.id, { friend: g.friend, birthday: g.birthday, gifts: [] });
    out.get(g.friend.id).gifts.push(g);
  }
  return [...out.values()];
});

async function markGiven(gift) {
  try {
    const occasion = gift.birthday && gift.birthday.days <= 30 ? t('gifts.birthday') : gift.occasion;
    await api(`/gifts/${gift.id}`, { method: 'PATCH', body: { given_on: today, occasion } });
    ideas.value = ideas.value.filter((g) => g.id !== gift.id);
    showToast(t('gifts.markedGiven'));
  } catch (err) {
    showToast(errorText(err));
  }
}
</script>

<template>
  <TopBar :title="t('gifts.all')" back="/" />
  <main>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="!ideas" class="muted center">…</p>
    <div v-else-if="!ideas.length" class="empty">
      <p>{{ t('gifts.allEmpty') }}</p>
    </div>
    <ul v-else class="card-list spaced">
      <li v-for="g in groups" :key="g.friend.id" class="gift-group">
        <RouterLink :to="`/friend/${g.friend.id}`" class="person-row">
          <Avatar :friend="g.friend" />
          <span class="person-body">
            <strong>{{ g.friend.name }}</strong>
            <span v-if="g.birthday" class="meta">
              <span><Icon name="cake" /> {{ g.birthday.days === 0 ? t('home.birthdayToday') : `${formatDate(g.birthday.date)} · ${relativeDay(g.birthday.date, today)}` }}</span>
              <span v-if="g.birthday.age">{{ t('home.turns', { age: g.birthday.age }) }}</span>
            </span>
          </span>
        </RouterLink>
        <ul class="plain-list gift-list">
          <li v-for="gift in g.gifts" :key="gift.id">
            <Icon name="gift" />
            <span class="grow">{{ gift.title }}<small v-if="gift.occasion" class="muted"> · {{ gift.occasion }}</small></span>
            <button class="btn small" @click="markGiven(gift)">{{ t('gifts.given') }}</button>
          </li>
        </ul>
      </li>
    </ul>
  </main>
</template>
