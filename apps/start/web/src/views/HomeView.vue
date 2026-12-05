<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api, session } from '../kit/api.js';
import { APPS, otherApps } from '../kit/links.js';
import { lang, t } from '../i18n.js';
import { errorText, isoDate, relativeDay, showToast } from '../kit/util.js';
import { cardFor } from '../today.js';
import { withoutTwins } from '../lib/birthdays.js';
import { SNAPSHOT_PREFIX } from '../session.js';
import { arrange } from '../lib/modes.js';
import { layout, loadPrefs, mode, prefs, setMode } from '../modes.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import PulsCard from '../components/PulsCard.vue';
import CaptureBox from '../components/CaptureBox.vue';
import LayoutEditor from '../components/LayoutEditor.vue';
import SearchPanel from '../components/SearchPanel.vue';

// The apps from HOMESTACK_APPS as big tiles, and "Heute" from the apps that answer it, both in
// the order and with what you picked for the mode shown (private or work: modes.js). In work
// mode To-do and Notizbuch send only your work area.
const sections = ref(null); // null while loading
const failed = ref(false);
const loadedAt = ref(0);
const cachedAt = ref(0); // non-zero when showing a cached snapshot (loading slowly or offline)
const refreshing = ref(false);
const today = ref(isoDate());
const broken = ref({}); // apps whose icon didn't load: their first letter instead
const now = ref(new Date()); // for the greeting, so a tab kept open says good evening later on
const editing = ref(false);
const searching = ref(false);

// Offline last-known snapshot per mode in localStorage
const snapshotKey = (m) => `${SNAPSHOT_PREFIX}${m}`;
function readSnapshot(m) {
  try {
    const raw = localStorage.getItem(snapshotKey(m));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.sections) ? parsed : null;
  } catch {
    return null;
  }
}
function writeSnapshot(m, nextSections) {
  try {
    localStorage.setItem(snapshotKey(m), JSON.stringify({ sections: nextSections, savedAt: Date.now(), date: today.value }));
  } catch {
    // storage full or unavailable
  }
}
function applySnapshot(m) {
  const snap = readSnapshot(m);
  if (!snap) return false;
  sections.value = snap.sections;
  cachedAt.value = snap.savedAt || Date.now();
  failed.value = false;
  return true;
}

// "/" opens the search on a computer (not while typing somewhere)
function onSlash(e) {
  if (e.key === '/' && !searching.value && !e.target.closest?.('input, textarea, select, [contenteditable]')) {
    e.preventDefault();
    searching.value = true;
  }
}

// One ask at a time: coming back to the tab while the first is still slow doesn't ask again.
// A mode switch meanwhile asks again once the first is done.
let loading = null;
let loadingMode = null;
let again = false;
function load({ force = false } = {}) {
  if (loading) {
    if (force || loadingMode !== mode.value) again = true;
    return loading;
  }
  const requestedMode = mode.value;
  loadingMode = requestedMode;
  refreshing.value = true;
  loading = (async () => {
    try {
      const data = await api(`/today?mode=${requestedMode}`);
      today.value = isoDate();
      writeSnapshot(requestedMode, data.sections);
      if (requestedMode === mode.value) {
        sections.value = data.sections;
        failed.value = false;
        cachedAt.value = 0;
        loadedAt.value = Date.now();
      }
    } catch {
      today.value = isoDate();
      if (requestedMode === mode.value) {
        failed.value = true;
        const snap = readSnapshot(requestedMode);
        if (sections.value !== null && (cachedAt.value || loadedAt.value)) {
          cachedAt.value ||= loadedAt.value || snap?.savedAt || Date.now();
        } else if (snap) {
          sections.value = snap.sections;
          cachedAt.value = snap.savedAt || Date.now();
        } else {
          sections.value ??= [];
          cachedAt.value = 0;
        }
      }
    }
  })().finally(() => {
    loading = null;
    loadingMode = null;
    refreshing.value = false;
    if (again) {
      again = false;
      load();
    }
  });
  return loading;
}
watch(mode, (next) => {
  if (!applySnapshot(next)) {
    sections.value = null;
    cachedAt.value = 0;
    failed.value = false;
  }
  load();
});

// Reload automatically when the calendar date rolls over past midnight
function checkDateRollover() {
  const current = isoDate();
  if (current !== today.value) {
    today.value = current;
    load({ force: true });
    return true;
  }
  return false;
}

// Coming back to the page (the app from the background, the tab) after a while: fresh, since
// what's due changes with the day
function onVisible() {
  if (document.visibilityState !== 'visible') return;
  now.value = new Date();
  if (!checkDateRollover() && Date.now() - loadedAt.value > 5 * 60_000) load();
}
function onOnline() {
  if (failed.value || cachedAt.value) load({ force: true });
}
let clock;
onMounted(() => {
  applySnapshot(mode.value);
  // The layouts first (they're small), so the page doesn't jump when they come; Heute without
  // waiting, if they don't
  loadPrefs().catch(() => {}).finally(() => load());
  document.addEventListener('visibilitychange', onVisible);
  document.addEventListener('keydown', onSlash);
  window.addEventListener('online', onOnline);
  clock = setInterval(() => {
    now.value = new Date();
    checkDateRollover();
  }, 60_000);
});
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisible);
  document.removeEventListener('keydown', onSlash);
  window.removeEventListener('online', onOnline);
  clearInterval(clock);
});

const cachedLabel = computed(() => {
  if (!cachedAt.value) return '';
  const at = new Date(cachedAt.value);
  const sameDay = isoDate(at) === today.value;
  const when = sameDay
    ? new Intl.DateTimeFormat(lang.value, { timeStyle: 'short' }).format(at)
    : new Intl.DateTimeFormat(lang.value, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(at);
  return t(failed.value ? 'today.offlineCached' : 'today.cached', { when });
});

const greeting = computed(() => {
  const h = now.value.getHours();
  const word = h < 5 ? 'night' : h < 11 ? 'morning' : h < 18 ? 'day' : h < 23 ? 'evening' : 'night';
  const first = (session.user?.display_name || '').split(' ')[0];
  const name = first.charAt(0).toUpperCase() + first.slice(1);
  return name ? `${t(`hello.${word}`)}, ${name}` : t(`hello.${word}`);
});
const dateLine = computed(() => new Intl.DateTimeFormat(lang.value, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${today.value}T12:00`)));

const appUrl = (id) => otherApps.value.find((a) => a.id === id)?.url ?? null;
const appName = (id) => APPS[id]?.name || id;

// --- the tiles and the cards, as the mode's layout has them ---

const tiles = computed(() => arrange(otherApps.value, layout.value.apps).shown);

// Every app set up for Heute (also the ones with nothing today), for the editor
const cardChoices = computed(() => (sections.value || []).map((s) => ({ id: s.app, name: appName(s.app), url: appUrl(s.app) })));

// Puls draws its own card (PulsCard: logging from here), always there: food is logged every day
const cards = computed(() => {
  // Someone in Contacts and Stammbaum: the birthday once, on Stammbaum's card (lib/birthdays.js)
  const built = withoutTwins(sections.value || [])
    .filter((s) => s.data)
    .map((s) => ({ id: s.app, app: s.app, name: appName(s.app), url: appUrl(s.app), data: s.data, ...cardFor(s, appUrl(s.app), today.value) }))
    .filter((c) => c.app === 'puls' || c.rows.length || c.note);
  return arrange(built, layout.value.cards).shown;
});
const hiddenCards = computed(() => new Set(layout.value.cards?.hidden || []));
// A card that wrote something comes back from its app: it takes the old one's place
function replaceSection(app, data) {
  sections.value = sections.value.map((s) => (s.app === app ? { app, data } : s));
  writeSnapshot(mode.value, sections.value);
}
// Unreachable apps that would show in this mode
const unreachable = computed(() => (sections.value || []).filter((s) => s.error && !hiddenCards.value.has(s.app)));

// The field to capture a task or a note: with To-do or Notizbuch answering
const answers = (app) => (sections.value || []).some((s) => s.app === app && s.data);
const canTask = computed(() => answers('todo'));
const canNote = computed(() => answers('notizbuch'));
const canEvent = computed(() => answers('calendar'));

// --- a gift for a birthday: a task in To-do three days before, about the person ---

const gifting = ref(new Set());
async function addGift(app, row) {
  const { id, name, date } = row.gift;
  const key = `${app}:${id}`;
  if (gifting.value.has(key)) return;
  gifting.value = new Set([...gifting.value, key]);
  const before = new Date(`${date}T12:00`);
  before.setDate(before.getDate() - 3);
  const due = isoDate(before) < today.value ? today.value : isoDate(before);
  try {
    // No mode: a gift is private, whatever Start shows. Only Contacts birthdays carry a Contacts id.
    const body = { text: t('gift.title', { name: name.split(' ')[0] }), due_date: due };
    if (app === 'contacts' && Number.isInteger(id)) body.people = [{ id, name }];
    const answer = await api('/today/todo/task', { method: 'POST', body });
    // Only patch the To-do card directly when the active mode shows all areas (unfiltered);
    // never overwrite a work-mode To-do card with private tasks.
    const activeArea = prefs.value?.areas?.[mode.value] || '';
    if (!activeArea) replaceSection('todo', answer.data);
    else if (mode.value === 'private') load({ force: true });
    const added = answer.data.added || {};
    showToast(added.existing ? t('gift.exists') : t('gift.added', { when: relativeDay(added.due_date || due) }));
  } catch (err) {
    showToast(err?.code === 'unreachable' ? t('errors.unreachableApp', { app: 'To-do' }) : errorText(err));
  } finally {
    const next = new Set(gifting.value);
    next.delete(key);
    gifting.value = next;
  }
}

// --- a plan in Contacts whose day has passed: did it happen? ---

const settling = ref(new Set());
async function settle(app, row, status) {
  const key = `${app}:${row.settle}`;
  if (settling.value.has(key)) return;
  settling.value = new Set([...settling.value, key]);
  try {
    await api(`/today/${app}/settle`, { method: 'POST', body: { id: row.settle, status } });
    // Contacts answers with the plan; the card comes again with the next load
    const s = sections.value.find((x) => x.app === app);
    if (s?.data) replaceSection(app, { ...s.data, open: (s.data.open || []).filter((e) => e.id !== row.settle) });
    showToast(t(status === 'done' ? 'settle.done' : 'settle.cancelled', { title: row.title }));
  } catch (err) {
    showToast(err?.code === 'unreachable' ? t('errors.unreachableApp', { app: 'Contacts' }) : errorText(err));
  } finally {
    const rest = new Set(settling.value);
    rest.delete(key);
    settling.value = rest;
  }
}

// --- the page of a book you're reading (Regal), asked for in a small prompt ---

const paging = ref(new Set());
async function setPage(app, row) {
  const { id, page, pages } = row.page;
  const key = `${app}:${id}`;
  if (paging.value.has(key)) return;
  const typed = window.prompt(pages ? t('page.askOf', { title: row.title, pages }) : t('page.ask', { title: row.title }), page ?? '');
  if (typed === null || !typed.trim()) return;
  const next = Number(typed.trim());
  if (!Number.isInteger(next) || next < 0 || (pages && next > pages)) return showToast(t('page.bad'));
  paging.value = new Set([...paging.value, key]);
  try {
    const answer = await api(`/today/${app}/page`, { method: 'POST', body: { id, page: next, mode: mode.value } });
    replaceSection(app, answer.data);
    showToast(t('page.done', { page: next }));
  } catch (err) {
    showToast(err?.code === 'unreachable' ? t('errors.unreachableApp', { app: 'Regal' }) : errorText(err));
  } finally {
    const rest = new Set(paging.value);
    rest.delete(key);
    paging.value = rest;
  }
}

// --- ticking off from a card, with an undo: a task in To-do, a post in Backlog, an issue in
// Stapel, an episode in Watchlist ---

const TICK_APPS = { todo: 'To-do', backlog: 'Backlog', stapel: 'Stapel', watchlist: 'Watchlist' };
// "Erledigt" for a task, "Gesehen" for an episode, "Gelesen" for what you read
const TICK_WORDS = { todo: ['today.tick', 'today.done'], watchlist: ['today.seen', 'today.seenDone'] };
const tickText = (app, title) => t((TICK_WORDS[app] || ['today.read'])[0], { title });
const tickHint = (app) => t((TICK_WORDS[app] || [null, 'today.readDone'])[1]);

const ticking = ref(new Set()); // "<app>:<id>" while it's being sent
async function tick(app, row) {
  const key = `${app}:${row.tick}`;
  if (!TICK_APPS[app] || ticking.value.has(key)) return;
  ticking.value = new Set([...ticking.value, key]);
  try {
    const answer = await api(`/today/${app}/done`, { method: 'POST', body: { id: row.tick, mode: mode.value } });
    replaceSection(app, answer.data);
    const undo = answer.data.undo;
    showToast(tickText(app, row.title), {
      label: t('today.undo'),
      run: async () => {
        try {
          replaceSection(app, (await api(`/today/${app}/undo`, { method: 'POST', body: { undo, mode: mode.value } })).data);
        } catch (err) {
          showToast(errorText(err));
        }
      },
    });
  } catch (err) {
    showToast(err?.code === 'unreachable' ? t('errors.unreachableApp', { app: TICK_APPS[app] }) : errorText(err));
  } finally {
    const next = new Set(ticking.value);
    next.delete(key);
    ticking.value = next;
  }
}
</script>

<template>
  <TopBar title="Start" class="phone-only">
    <button type="button" class="icon-btn" :class="{ spinning: refreshing }" :disabled="refreshing" :aria-label="t('today.refresh')" :title="t('today.refresh')" @click="load({ force: true })">
      <Icon name="refresh" />
    </button>
  </TopBar>
  <main class="wide" :class="`mode-${mode}`">
    <header class="hello">
      <div>
        <h1>{{ greeting }}</h1>
        <p class="muted">{{ dateLine }}</p>
      </div>
      <div class="hello-tools">
        <div class="segmented mode-switch" role="radiogroup" :aria-label="t('mode.label')">
          <button v-for="m in ['private', 'work']" :key="m" type="button" role="radio" :class="{ active: mode === m }" :aria-checked="mode === m" @click="setMode(m)">
            {{ t(`mode.${m}`) }}
          </button>
        </div>
        <button type="button" class="icon-btn desktop-only" :class="{ spinning: refreshing }" :disabled="refreshing" :aria-label="t('today.refresh')" :title="t('today.refresh')" @click="load({ force: true })">
          <Icon name="refresh" />
        </button>
        <button v-if="otherApps.length" type="button" class="icon-btn" :aria-label="t('search.open')" :title="t('search.open')" @click="searching = true">
          <Icon name="search" />
        </button>
        <button v-if="prefs" type="button" class="icon-btn" :class="{ active: editing }" :aria-pressed="editing" :aria-label="t('mode.customise')" :title="t('mode.customise')" @click="editing = !editing">
          <Icon name="edit" />
        </button>
      </div>
    </header>

    <SearchPanel v-if="searching" :mode="mode" @close="searching = false" />

    <LayoutEditor v-if="editing && prefs" :apps="otherApps" :cards="cardChoices" @done="editing = false" />

    <template v-else>
      <CaptureBox v-if="canTask || canNote || canEvent" :task="canTask" :note="canNote" :event="canEvent" :mode="mode" @update="replaceSection" />

      <nav v-if="tiles.length" class="home-apps" :aria-label="t('nav.label')">
        <a v-for="a in tiles" :key="a.id" :href="a.url" target="_blank" rel="noopener" class="home-app">
          <img v-if="!broken[a.id]" :src="`${a.url}/icon.svg`" alt="" width="52" height="52" @error="broken[a.id] = true" />
          <span v-else class="letter" :style="{ background: a.color }" aria-hidden="true">{{ a.name[0] }}</span>
          <span class="name">{{ a.name }}</span>
        </a>
      </nav>
      <p v-else-if="!otherApps.length" class="info hint">{{ t('home.noApps') }}</p>

      <section class="today">
        <div class="today-head">
          <h2>{{ t('today.title') }}</h2>
          <span v-if="cachedLabel" class="today-cached muted small" role="status">{{ cachedLabel }}</span>
        </div>
        <p v-if="sections === null" class="muted">{{ t('today.loading') }}</p>
        <template v-else>
          <p v-if="failed && !cachedAt" class="info warn-box">{{ t('errors.generic') }}</p>
          <p v-else-if="!sections.length" class="muted today-quiet">{{ t('today.notSetUp') }}</p>
          <p v-else-if="sections.every((s) => hiddenCards.has(s.app))" class="muted today-quiet">{{ t('today.hiddenAll', { mode: t(`mode.${mode}`) }) }}</p>
          <p v-else-if="!cards.length && !unreachable.length" class="muted today-quiet">{{ t('today.quiet') }}</p>

          <div class="today-cards">
            <section v-for="c in cards" :key="c.app" class="card today-card">
              <component :is="c.url ? 'a' : 'div'" v-bind="c.url ? { href: c.url, target: '_blank', rel: 'noopener' } : {}" class="today-card-head">
                <img v-if="c.url" :src="`${c.url}/icon.svg`" alt="" width="26" height="26" @error="(e) => (e.target.style.visibility = 'hidden')" />
                <h3>{{ c.name }}</h3>
                <span v-if="c.count" class="count" :class="{ overdue: c.countOverdue }">{{ c.count }}</span>
              </component>
              <p v-if="c.note" class="muted small">{{ c.note }}</p>
              <PulsCard v-if="c.app === 'puls'" :data="c.data" :url="c.url" @update="(data) => replaceSection('puls', data)" />
              <ul v-else class="today-rows">
                <li v-for="r in c.rows" :key="r.key">
                  <button v-if="r.tick" type="button" class="tick" :disabled="ticking.has(`${c.app}:${r.tick}`)" :aria-label="tickText(c.app, r.title)" :title="tickHint(c.app)" @click="tick(c.app, r)">
                    <Icon name="check" />
                  </button>
                  <component :is="r.href ? 'a' : 'div'" v-bind="r.href ? { href: r.href, target: '_blank', rel: 'noopener' } : {}" class="today-row" :class="{ overdue: r.overdue }">
                    <img v-if="r.image" :src="r.image" alt="" class="thumb" :class="{ 'wide-thumb': r.imageWide }" loading="lazy" @error="(e) => (e.target.style.visibility = 'hidden')" />
                    <span v-else-if="r.cover" class="thumb" :class="{ 'wide-thumb': r.imageWide }" aria-hidden="true"></span>
                    <span v-else-if="r.icon" class="mark"><Icon :name="r.icon" /></span>
                    <span class="body">
                      <span class="title"><span v-if="r.prio" class="prio">{{ r.prio }}</span>{{ r.title }}</span>
                      <span v-if="r.detail" class="detail">{{ r.detail }}</span>
                      <span v-if="r.progress != null" class="progress"><span :style="{ width: `${Math.round(r.progress * 100)}%` }"></span></span>
                    </span>
                    <span v-if="r.when" class="when">{{ r.when }}</span>
                  </component>
                  <template v-if="r.settle">
                    <button type="button" class="icon-btn gift" :disabled="settling.has(`${c.app}:${r.settle}`)" :aria-label="t('settle.yes', { title: r.title })" :title="t('settle.yes', { title: r.title })" @click="settle(c.app, r, 'done')">
                      <Icon name="check" />
                    </button>
                    <button type="button" class="icon-btn gift" :disabled="settling.has(`${c.app}:${r.settle}`)" :aria-label="t('settle.no', { title: r.title })" :title="t('settle.no', { title: r.title })" @click="settle(c.app, r, 'cancelled')">
                      <Icon name="close" />
                    </button>
                  </template>
                  <button v-if="r.page" type="button" class="icon-btn gift" :disabled="paging.has(`${c.app}:${r.page.id}`)" :aria-label="t('page.label', { title: r.title })" :title="t('page.label', { title: r.title })" @click="setPage(c.app, r)">
                    <Icon name="bookmark" />
                  </button>
                  <button v-if="r.gift && canTask" type="button" class="icon-btn gift" :disabled="gifting.has(`${c.app}:${r.gift.id}`)" :aria-label="t('gift.label', { name: r.title })" :title="t('gift.label', { name: r.title })" @click="addGift(c.app, r)">
                    <Icon name="gift" />
                  </button>
                </li>
              </ul>
              <a v-if="c.more && c.url" :href="c.url" target="_blank" rel="noopener" class="today-more">{{ t('today.more', { n: c.more }) }}</a>
              <span v-else-if="c.more" class="today-more">{{ t('today.more', { n: c.more }) }}</span>
            </section>
          </div>

          <!-- Why an app wasn't reachable is in Start's log (the server keeps internal addresses to itself) -->
          <p v-if="unreachable.length" class="muted small today-errors">
            {{ t('today.unreachable', { apps: unreachable.map((s) => appName(s.app)).join(', ') }) }}
          </p>
        </template>
      </section>
    </template>
  </main>
</template>
