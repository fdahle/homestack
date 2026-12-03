<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '../kit/api.js';
import { errorText, relativeDay, showToast } from '../kit/util.js';
import { t } from '../i18n.js';
import { load } from '../store.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import Icon from '../kit/components/Icon.vue';

// Your calendars (ICS links: add, rename, private or work, colour, fetch now, remove), the
// colour of your own appointments, the homestack apps in the calendar (in which mode), the
// addresses to subscribe to on the phone, then light or dark and the account.

const feeds = ref(null);
const sources = ref([]);
const colors = ref([]);
const workArea = ref('');
const ownColor = ref('');
const subscriptions = ref(null);

async function refreshList() {
  const answer = await api('/feeds');
  feeds.value = answer.feeds;
  sources.value = answer.sources;
  colors.value = answer.colors;
  workArea.value = answer.todo_work_area;
  ownColor.value = answer.own_color;
}
onMounted(() => {
  refreshList().catch((err) => showToast(errorText(err)));
  api('/subscriptions').then((s) => (subscriptions.value = s), () => {});
});

// --- your own appointments' colour ---

async function setOwnColor(c) {
  try {
    ownColor.value = (await api('/sources', { method: 'PUT', body: { own_color: c } })).own_color;
    load();
  } catch (err) {
    showToast(errorText(err));
  }
}

// --- the addresses for the phone's calendar: one per mode ---

const subscriptionRows = computed(() => ['all', 'private', 'work'].map((m) => ({ mode: m, url: subscriptions.value?.[m] ? `${location.origin}${subscriptions.value[m]}` : '' })));
async function makeAddress(m, again = false) {
  if (again && !confirm(t('subscribe.newConfirm'))) return;
  try {
    subscriptions.value = await api(`/subscriptions/${m}`, { method: 'POST' });
  } catch (err) {
    showToast(errorText(err));
  }
}
async function dropAddress(m) {
  if (!confirm(t('subscribe.offConfirm'))) return;
  try {
    subscriptions.value = await api(`/subscriptions/${m}`, { method: 'DELETE' });
  } catch (err) {
    showToast(errorText(err));
  }
}
async function copy(url) {
  try {
    await navigator.clipboard.writeText(url);
    showToast(t('subscribe.copied'));
  } catch {
    showToast(errorText());
  }
}
const webcal = (url) => url.replace(/^https?:/, 'webcal:');

// --- adding one ---

const form = reactive({ name: '', url: '', kind: 'work', color: 'blue' });
const adding = ref(false);
async function add() {
  if (adding.value) return;
  adding.value = true;
  try {
    const feed = await api('/feeds', { method: 'POST', body: { ...form } });
    showToast(t('settings.added', { name: feed.name }));
    Object.assign(form, { name: '', url: '' });
    await refreshList();
    load();
  } catch (err) {
    showToast(errorText(err));
  } finally {
    adding.value = false;
  }
}

// --- changing one ---

async function change(feed, fields) {
  try {
    Object.assign(feed, await api(`/feeds/${feed.id}`, { method: 'PATCH', body: fields }));
    load();
  } catch (err) {
    showToast(errorText(err));
    refreshList();
  }
}
const busy = ref(0);
async function refetch(feed) {
  busy.value = feed.id;
  try {
    Object.assign(feed, await api(`/feeds/${feed.id}/refresh`, { method: 'POST' }));
    showToast(feed.error ? errorText({ code: feed.error }) : t('settings.refreshed'));
    load();
  } catch (err) {
    showToast(errorText(err));
  } finally {
    busy.value = 0;
  }
}
async function remove(feed) {
  if (!confirm(t('settings.removeConfirm', { name: feed.name }))) return;
  try {
    await api(`/feeds/${feed.id}`, { method: 'DELETE' });
    feeds.value = feeds.value.filter((f) => f.id !== feed.id);
    showToast(t('settings.removed'));
    load();
  } catch (err) {
    showToast(errorText(err));
  }
}
const status = (f) => (f.error ? errorText({ code: f.error }) : f.fetched_at ? t('settings.fetched', { when: relativeDay(f.fetched_at) }) : t('settings.never'));

// --- the apps ---

async function setWorkArea(value) {
  try {
    workArea.value = (await api('/sources', { method: 'PUT', body: { todo_work_area: value } })).todo_work_area;
    showToast(t('settings.saved'));
    load();
  } catch (err) {
    showToast(errorText(err));
  }
}
async function setSource(id, kind) {
  try {
    const kinds = await api('/sources', { method: 'PUT', body: { [id]: kind } });
    for (const s of sources.value) s.kind = kinds[s.id];
    load();
  } catch (err) {
    showToast(errorText(err));
  }
}
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup v-if="feeds" :title="t('settings.calendars')" :note="t('settings.calendarsNote')">
        <div v-for="f in feeds" :key="f.id" class="feed-row set-row stack">
          <span class="feed-dot" :style="{ background: `var(--cal-${f.color})` }" aria-hidden="true"></span>
          <span class="set-label">
            <input class="feed-name" :value="f.name" maxlength="60" :aria-label="t('settings.name')" @change="(e) => e.target.value.trim() && change(f, { name: e.target.value.trim() })" />
            <small class="set-hint">{{ f.address }} · <span :class="{ 'feed-error': f.error }">{{ status(f) }}</span></small>
          </span>
          <span class="set-control feed-controls">
            <span class="segmented" role="radiogroup" :aria-label="t('settings.kind')">
              <button v-for="k in ['private', 'work']" :key="k" type="button" role="radio" :class="{ active: f.kind === k }" :aria-checked="f.kind === k" @click="change(f, { kind: k })">{{ t(`modes.${k}`) }}</button>
            </span>
            <span class="swatches" role="radiogroup" :aria-label="t('settings.color')">
              <button v-for="c in colors" :key="c" type="button" role="radio" class="swatch" :class="{ active: f.color === c }" :aria-checked="f.color === c" :aria-label="c" :style="{ background: `var(--cal-${c})` }" @click="change(f, { color: c })"></button>
            </span>
            <button type="button" class="icon-btn" :disabled="busy === f.id" :aria-label="t('settings.refresh')" :title="t('settings.refresh')" @click="refetch(f)"><Icon name="refresh" /></button>
            <button type="button" class="icon-btn danger" :aria-label="t('settings.remove')" :title="t('settings.remove')" @click="remove(f)"><Icon name="trash" /></button>
          </span>
        </div>

        <form class="feed-add set-row stack" @submit.prevent="add">
          <Icon name="plus" class="set-icon" />
          <span class="set-label">{{ t('settings.add') }}</span>
          <span class="set-control feed-form">
            <input v-model="form.name" type="text" maxlength="60" :placeholder="t('settings.namePlaceholder')" :aria-label="t('settings.name')" required />
            <input v-model="form.url" type="url" inputmode="url" :placeholder="t('settings.urlPlaceholder')" :aria-label="t('settings.url')" required />
            <span class="segmented" role="radiogroup" :aria-label="t('settings.kind')">
              <button v-for="k in ['private', 'work']" :key="k" type="button" role="radio" :class="{ active: form.kind === k }" :aria-checked="form.kind === k" @click="form.kind = k">{{ t(`modes.${k}`) }}</button>
            </span>
            <span class="swatches" role="radiogroup" :aria-label="t('settings.color')">
              <button v-for="c in colors" :key="c" type="button" role="radio" class="swatch" :class="{ active: form.color === c }" :aria-checked="form.color === c" :aria-label="c" :style="{ background: `var(--cal-${c})` }" @click="form.color = c"></button>
            </span>
            <button type="submit" class="btn primary small" :disabled="adding || !form.name.trim() || !form.url.trim()">{{ adding ? t('settings.adding') : t('settings.add') }}</button>
          </span>
        </form>
        <details class="feed-how set-row">
          <summary>{{ t('settings.howTitle') }}</summary>
          <p>{{ t('settings.howOutlook') }}</p>
          <p>{{ t('settings.howGoogle') }}</p>
          <p>{{ t('settings.howIcloud') }}</p>
        </details>
      </SettingsGroup>

      <SettingsGroup v-if="ownColor" :title="t('own.name')" :note="t('own.settingsNote')">
        <SettingsRow :label="t('settings.color')">
          <span class="swatches" role="radiogroup" :aria-label="t('settings.color')">
            <button v-for="c in colors" :key="c" type="button" role="radio" class="swatch" :class="{ active: ownColor === c }" :aria-checked="ownColor === c" :aria-label="c" :style="{ background: `var(--cal-${c})` }" @click="setOwnColor(c)"></button>
          </span>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup v-if="sources.length" :title="t('settings.apps')" :note="t('settings.appsNote')">
        <SettingsRow v-for="s in sources" :key="s.id" :label="t(`settings.appNames.${s.id}`)" :hint="s.available ? t(`settings.appHints.${s.id}`) : t('settings.notLinked')" stack>
          <span class="segmented" role="radiogroup" :aria-label="t(`settings.appNames.${s.id}`)">
            <button v-for="k in ['private', 'work', 'both', 'off']" :key="k" type="button" role="radio" :disabled="!s.available" :class="{ active: s.kind === k }" :aria-checked="s.kind === k" @click="setSource(s.id, k)">{{ t(`modes.${k}`) }}</button>
          </span>
        </SettingsRow>
        <SettingsRow v-if="sources.some((s) => s.id === 'todo' && s.available)" :label="t('settings.workArea')" :hint="t('settings.workAreaHint')">
          <input class="feed-area" type="text" maxlength="40" :value="workArea" :placeholder="t('settings.workAreaAll')" :aria-label="t('settings.workArea')" @change="(e) => setWorkArea(e.target.value)" />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup v-if="subscriptions" :title="t('subscribe.title')" :note="t('subscribe.note')">
        <div v-for="r in subscriptionRows" :key="r.mode" class="set-row stack sub-row">
          <span class="set-label">
            {{ t(`subscribe.modes.${r.mode}`) }}
            <small class="set-hint">{{ t(`subscribe.hints.${r.mode}`) }}</small>
          </span>
          <span v-if="r.url" class="set-control sub-control">
            <input class="sub-url" :value="r.url" readonly :aria-label="t('subscribe.address')" @focus="$event.target.select()" />
            <span class="row-buttons">
              <button type="button" class="btn small" @click="copy(r.url)"><Icon name="copy" />{{ t('subscribe.copy') }}</button>
              <a class="btn small subtle" :href="webcal(r.url)"><Icon name="calendar" />{{ t('subscribe.open') }}</a>
              <button type="button" class="btn small subtle" @click="makeAddress(r.mode, true)"><Icon name="refresh" />{{ t('subscribe.renew') }}</button>
              <button type="button" class="btn small subtle danger" @click="dropAddress(r.mode)">{{ t('subscribe.off') }}</button>
            </span>
          </span>
          <span v-else class="set-control">
            <button type="button" class="btn small" @click="makeAddress(r.mode)"><Icon name="plus" />{{ t('subscribe.make') }}</button>
          </span>
        </div>
      </SettingsGroup>

      <GeneralSettings />
    </main>
  </SplitView>
</template>
