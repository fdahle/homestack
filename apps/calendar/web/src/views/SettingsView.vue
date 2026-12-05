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
import RestoreRow from '../kit/components/RestoreRow.vue';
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
// A new address for one (checked like a new calendar)
async function editUrl(feed) {
  const url = prompt(t('settings.editUrl'), '');
  if (!url?.trim()) return;
  busy.value = feed.id;
  try {
    Object.assign(feed, await api(`/feeds/${feed.id}`, { method: 'PATCH', body: { url: url.trim() } }));
    showToast(t('settings.saved'));
    load();
  } catch (err) {
    showToast(errorText(err));
  } finally {
    busy.value = 0;
  }
}
// The arrows: one place up or down (the order of the calendars in the views' filters)
async function move(i, by) {
  const ids = feeds.value.map((f) => f.id);
  const j = i + by;
  if (j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  try {
    feeds.value = (await api('/feeds/order', { method: 'PUT', body: { ids } })).feeds;
    load();
  } catch (err) {
    showToast(errorText(err));
    refreshList();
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

// --- meeting reminders: how long before, and this device's push ---

const remind = ref(null); // { key, minutes, choices }
const pushState = ref('unknown'); // unsupported | denied | off | on
const pushBusy = ref(false);
async function registration() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  return navigator.serviceWorker.getRegistration();
}
async function checkPush() {
  const reg = await registration();
  if (!reg) return (pushState.value = 'unsupported');
  if (Notification.permission === 'denied') return (pushState.value = 'denied');
  pushState.value = (await reg.pushManager.getSubscription()) ? 'on' : 'off';
}
const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function enablePush() {
  pushBusy.value = true;
  try {
    if ((await Notification.requestPermission()) !== 'granted') return await checkPush();
    const reg = await registration();
    const before = await reg.pushManager.getSubscription();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(remind.value.key) });
    try {
      await api('/push/subscribe', { method: 'POST', body: sub.toJSON() });
    } catch (err) {
      if (!before) await sub.unsubscribe().catch(() => {});
      throw err;
    }
    await checkPush();
  } catch (err) {
    await checkPush().catch(() => {});
    showToast(errorText(err));
  } finally {
    pushBusy.value = false;
  }
}
async function disablePush() {
  pushBusy.value = true;
  try {
    const sub = await (await registration())?.pushManager.getSubscription();
    if (sub) {
      await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
      await sub.unsubscribe();
    }
    await checkPush();
  } catch (err) {
    showToast(errorText(err));
  } finally {
    pushBusy.value = false;
  }
}
async function setMinutes(minutes) {
  try {
    remind.value = await api('/push', { method: 'PUT', body: { minutes } });
  } catch (err) {
    showToast(errorText(err));
  }
}
async function testPush() {
  try {
    const { delivered } = await api('/push/test', { method: 'POST' });
    showToast(delivered ? t('settings.pushSent') : t('settings.pushNotDelivered'));
  } catch (err) {
    showToast(errorText(err));
  }
}
onMounted(async () => {
  try {
    remind.value = await api('/push');
  } catch {
    // the group stays away
  }
  checkPush().catch(() => (pushState.value = 'unsupported'));
});

// --- one-off .ics import & restore ---

const icsInput = ref(null);
const importingIcs = ref(false);
async function importIcs(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || importingIcs.value) return;
  importingIcs.value = true;
  try {
    const ics = await file.text();
    const { added, skipped } = await api('/import/ics', { method: 'POST', body: { ics } });
    load();
    if (!added && !skipped) showToast(t('settings.icsImportedEmpty'));
    else if (skipped) showToast(t('settings.icsImportedSkipped', { added, skipped }));
    else showToast(t('settings.icsImported', { added }));
  } catch (err) {
    showToast(errorText(err));
  } finally {
    importingIcs.value = false;
  }
}

function onRestored() {
  refreshList().catch((err) => showToast(errorText(err)));
  load();
}
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup v-if="feeds" :title="t('settings.calendars')" :note="t('settings.calendarsNote')">
        <div v-for="(f, i) in feeds" :key="f.id" class="feed-row set-row stack">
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
            <button type="button" class="icon-btn" :disabled="busy === f.id" :aria-label="t('settings.editUrl')" :title="t('settings.editUrl')" @click="editUrl(f)"><Icon name="edit" /></button>
            <template v-if="feeds.length > 1">
              <button type="button" class="icon-btn" :disabled="i === 0" :aria-label="t('settings.moveUp')" :title="t('settings.moveUp')" @click="move(i, -1)"><Icon name="arrow-up" /></button>
              <button type="button" class="icon-btn" :disabled="i === feeds.length - 1" :aria-label="t('settings.moveDown')" :title="t('settings.moveDown')" @click="move(i, 1)"><Icon name="arrow-down" /></button>
            </template>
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

      <SettingsGroup v-if="remind" :title="t('settings.reminders')" :note="t('settings.remindersNote')">
        <SettingsRow icon="clock" :label="t('settings.remindBefore')" stack>
          <span class="segmented" role="radiogroup" :aria-label="t('settings.remindBefore')">
            <button type="button" role="radio" :class="{ active: remind.minutes === null }" :aria-checked="remind.minutes === null" @click="setMinutes(null)">{{ t('settings.remindOff') }}</button>
            <button v-for="m in remind.choices" :key="m" type="button" role="radio" :class="{ active: remind.minutes === m }" :aria-checked="remind.minutes === m" @click="setMinutes(m)">{{ t('settings.remindMinutes', { n: m }) }}</button>
          </span>
        </SettingsRow>
        <template v-if="remind.minutes !== null">
          <SettingsRow icon="bell" :label="t('settings.pushDevice')" :hint="t(`settings.push.${pushState}`)">
            <button v-if="pushState === 'off'" type="button" class="btn small" :disabled="pushBusy || !remind.key" @click="enablePush">{{ t('settings.pushOn') }}</button>
            <button v-else-if="pushState === 'on'" type="button" class="btn small subtle" :disabled="pushBusy" @click="disablePush">{{ t('settings.pushOff') }}</button>
          </SettingsRow>
          <SettingsRow v-if="pushState === 'on'" icon="bell" :label="t('settings.pushTest')" action @click="testPush" />
        </template>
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

      <GeneralSettings>
        <SettingsRow icon="upload" :label="t('settings.importIcs')" :hint="importingIcs ? t('settings.importingIcs') : t('settings.importIcsHint')" action @click="icsInput.click()" />
        <input ref="icsInput" type="file" accept=".ics,text/calendar" hidden @change="importIcs" />
        <SettingsRow icon="download" :label="t('settings.export')" :hint="t('settings.exportHint')" href="/api/export.json" download />
        <RestoreRow :app="['calendar', 'termine']" :what="(b) => t('settings.restoreWhat', { events: b.own_events?.length ?? 0, feeds: b.feeds?.length ?? 0 })" @restored="onRestored" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
