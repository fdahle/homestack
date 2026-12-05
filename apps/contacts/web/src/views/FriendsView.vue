<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { errorText, eventChange, friendChange, isoDate, isOverdue, nextBirthday, RELATIONS, relativeDay, useShortcut } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import SplitView from '../kit/components/SplitView.vue';
import Avatar from '../components/Avatar.vue';

// Everyone: friends, colleagues, family. A person (and their edit form) opens beside the list on a computer,
// in its place on the phone; the list keeps its search and filters either way.
const route = useRoute();
const friends = ref(null);
const error = ref('');
const query = ref('');
const circle = ref(null); // circle name, or 'archived'
const relation = ref(null); // null or one of RELATIONS
const sort = ref(localStorageGet('contacts.sort') || localStorageGet('people.sort') || localStorageGet('stammtisch.friendSort') || 'name');
const today = isoDate();

function localStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
watch(sort, (v) => {
  try {
    localStorage.setItem('contacts.sort', v);
  } catch {
    // only a convenience
  }
});

async function load() {
  try {
    friends.value = await api('/friends');
  } catch (err) {
    error.value = errorText(err);
  }
}
onMounted(load);

// A friend saved or deleted beside the list shows here straight away
watch(friendChange, (change) => {
  if (!change || !friends.value) return;
  const i = friends.value.findIndex((f) => f.id === change.id);
  if (change.deleted) {
    if (i >= 0) friends.value.splice(i, 1);
  } else if (i >= 0) friends.value[i] = change.friend;
  else friends.value.push(change.friend);
});
// Events move "last seen" and "next plan"
watch(eventChange, load);

// "/" jumps to the search
const searchInput = ref(null);
useShortcut('/', () => searchInput.value?.focus());

const circles = computed(() => [...new Set((friends.value || []).filter((f) => !f.archived).flatMap((f) => f.circles))].sort((a, b) => a.localeCompare(b)));
const hasArchived = computed(() => (friends.value || []).some((f) => f.archived));
const hasRelations = computed(() => (friends.value || []).some((f) => !f.archived && f.relation && f.relation !== 'friend'));

// Case, accents and umlauts aside, ß as ss (as the server's search.js): "muller" finds Müller
const norm = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss');

// Days until the next birthday, for sorting (no birthday sorts last)
const birthdayIn = (f) => nextBirthday(f.birthday, today)?.days ?? 9999;

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
const lastTouch = (f) => f.last_contact || f.last_seen || '';
// Every word somewhere in what you know about them: name, work, city, how you met, notes,
// the things worth knowing and the gifts ("platform berlin" finds the colleague in Berlin)
const matchesQuery = (f, words) => {
  const text = norm([f.name, f.nickname, f.company, f.role, f.city, f.address, f.met_story, f.notes, f.fact_text, f.gift_text].join(' '));
  return words.every((w) => text.includes(w));
};

const shown = computed(() => {
  const words = norm(query.value).split(/\s+/).filter(Boolean);
  const list = (friends.value || [])
    .filter((f) => (circle.value === 'archived' ? f.archived : !f.archived))
    .filter((f) => !circle.value || circle.value === 'archived' || f.circles.includes(circle.value))
    .filter((f) => !relation.value || circle.value === 'archived' || (f.relation || 'friend') === relation.value)
    .filter((f) => !words.length || matchesQuery(f, words));
  if (sort.value === 'seen') return [...list].sort((a, b) => (a.last_seen || '').localeCompare(b.last_seen || '') * -1 || byName(a, b));
  if (sort.value === 'longest') {
    return [...list].sort((a, b) => {
      const oa = isOverdue(a, today) ? 0 : 1;
      const ob = isOverdue(b, today) ? 0 : 1;
      if (oa !== ob) return oa - ob;
      const ta = lastTouch(a);
      const tb = lastTouch(b);
      if (ta && tb) return ta.localeCompare(tb) || byName(a, b);
      if (ta !== tb) return ta ? -1 : 1;
      return byName(a, b);
    });
  }
  if (sort.value === 'birthday') return [...list].sort((a, b) => birthdayIn(a) - birthdayIn(b) || byName(a, b));
  return [...list].sort(byName);
});

const workLine = (f) => [f.role, f.company].filter(Boolean).join(' · ');

const overdue = (f) => isOverdue(f, today);
const isOpen = (f) => route.params.id === String(f.id) && route.name !== 'friend-event';
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.friends')">
      <RouterLink class="icon-btn" to="/friend/new" :aria-label="t('friends.add')" :title="t('friends.add')"><Icon name="userPlus" /></RouterLink>
    </TopBar>
    <main class="wide">
      <p v-if="error" class="error">{{ error }}</p>
      <p v-else-if="!friends" class="muted center">…</p>

      <div v-else-if="!friends.length" class="empty">
        <img src="/icon.svg" alt="" width="72" height="72" />
        <p>{{ t('friends.empty') }}</p>
        <RouterLink class="btn primary" to="/friend/new"><Icon name="userPlus" /> {{ t('friends.add') }}</RouterLink>
      </div>
      <template v-else>
        <div class="toolbar">
          <input ref="searchInput" v-model="query" type="search" :placeholder="t('friends.search')" :aria-label="t('friends.search')" />
          <select v-model="sort" :aria-label="t('friends.sort')">
            <option value="name">{{ t('friends.sortName') }}</option>
            <option value="seen">{{ t('friends.sortSeen') }}</option>
            <option value="longest">{{ t('friends.sortLongest') }}</option>
            <option value="birthday">{{ t('friends.sortBirthday') }}</option>
          </select>
        </div>
        <div v-if="hasRelations || circles.length || hasArchived" class="chips">
          <button class="chip" :class="{ active: !circle && !relation }" @click="circle = null; relation = null">{{ t('friends.all') }}</button>
          <template v-if="hasRelations">
            <button v-for="r in RELATIONS" :key="r" class="chip" :class="{ active: relation === r && circle !== 'archived' }" @click="if (circle === 'archived') circle = null; relation = relation === r ? null : r">{{ t(`relations.${r}`) }}</button>
          </template>
          <button v-for="c in circles" :key="c" class="chip" :class="{ active: circle === c }" @click="circle = circle === c ? null : c">{{ c }}</button>
          <button v-if="hasArchived" class="chip" :class="{ active: circle === 'archived' }" @click="circle = circle === 'archived' ? null : 'archived'"><Icon name="archive" /> {{ t('friends.archived') }}</button>
        </div>

        <ul class="card-list spaced friend-list">
          <li v-for="f in shown" :key="f.id">
            <RouterLink :to="`/friend/${f.id}`" class="person-row" :class="{ selected: isOpen(f) }">
              <Avatar :friend="f" :size="44" />
              <span class="person-body">
                <strong>{{ f.name }} <small v-if="f.nickname" class="muted">{{ f.nickname }}</small></strong>
                <span v-if="workLine(f)" class="meta work-meta">{{ workLine(f) }}</span>
                <span class="meta">
                  <span v-if="f.next_plan" class="ok-text">{{ t('friends.nextPlan', { when: relativeDay(f.next_plan, today) }) }}</span>
                  <span v-else-if="f.last_seen">{{ t('friends.lastSeen', { when: relativeDay(f.last_seen, today) }) }}</span>
                  <span v-else-if="f.last_contact">{{ t('friends.lastContact', { when: relativeDay(f.last_contact, today) }) }}</span>
                  <span v-if="f.relation && f.relation !== 'friend'" class="rel-tag">{{ t(`relation.${f.relation}`) }}</span>
                  <span v-if="f.circles.length">{{ f.circles.join(', ') }}</span>
                </span>
              </span>
              <span v-if="overdue(f)" class="dot-warn" :title="t('friends.overdue')"></span>
            </RouterLink>
          </li>
        </ul>
        <p v-if="!shown.length" class="muted center hint">{{ t('friends.noMatch') }}</p>
      </template>
    </main>
  </SplitView>
</template>
