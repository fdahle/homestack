<template>
  <div class="overlay" @mousedown="onOverlayMousedown" @click="onOverlayClick">
    <div ref="dialogEl" class="modal" role="dialog" aria-modal="true" aria-labelledby="share-modal-title" tabindex="-1">
      <div class="modal-header">
        <h2 id="share-modal-title">{{ t('share.title') }}</h2>
        <button class="close-btn" :aria-label="t('close')" @click="requestClose"><AppIcon name="close" /></button>
      </div>

      <div class="modal-body">
        <!-- Link list -->
        <div v-if="!showForm">
          <div v-if="store.items.length === 0" class="empty-state">
            {{ t('share.empty') }}
          </div>

          <div v-for="link in store.items" :key="link.token" class="link-row" :class="{ expired: isExpired(link) }">
            <div class="link-info">
              <div class="link-name">
                {{ link.name || t('share.untitled') }}
                <AppIcon v-if="link.hasPassword" name="lock" class="lock-icon" :title="t('share.passwordProtected')" />
                <span v-if="isExpired(link)" class="expired-badge">{{ t('share.expiredBadge') }}</span>
              </div>
              <div class="link-meta">
                <template v-if="link.markerCount != null">{{ t(link.markerCount === 1 ? 'share.markersOne' : 'share.markersMany', { n: link.markerCount }) }}</template><template v-else>{{ t('share.countUnavailable') }}</template>
                <template v-if="link.expiresAt"> · {{ t(isExpired(link) ? 'share.expiredOn' : 'share.expiresOn', { date: formatDate(link.expiresAt) }) }}</template>
              </div>
            </div>
            <div class="link-actions">
              <button class="icon-btn" :title="copied === link.token ? t('share.copied') : t('share.copyLink')" :aria-label="link.name ? t('share.copyLinkNamed', { name: link.name }) : t('share.copyLink')" @click="copyLink(link.token)">
                <AppIcon :name="copied === link.token ? 'check' : 'copy'" />
              </button>
              <button class="icon-btn edit-btn" :title="t('share.edit')" :aria-label="t('share.editNamed', { name: link.name || t('share.link') })" @click="editLink(link)">
                <AppIcon name="edit" />
              </button>
              <button class="icon-btn danger-btn" :title="t('delete')" :aria-label="t('share.deleteNamed', { name: link.name || t('share.link') })" @click="deleteLink(link.token)" :disabled="deleting === link.token">
                <AppIcon name="trash" />
              </button>
            </div>
          </div>

          <p v-if="listError" class="error">{{ listError }}</p>

          <div class="create-btn-row">
            <button class="btn-primary" @click="openCreateForm">
              <AppIcon name="plus" /> {{ t('share.newLink') }}
            </button>
          </div>
        </div>

        <!-- Create / Edit form -->
        <form v-else @submit.prevent="save">
          <div class="field">
            <label for="share-name">{{ t('share.name') }} <span class="optional">{{ t('share.optional') }}</span></label>
            <input id="share-name" v-model="form.name" type="text" :placeholder="t('share.namePlaceholder')" />
          </div>

          <div class="field" role="group" aria-labelledby="share-what-label">
            <label id="share-what-label">{{ t('share.what') }}</label><p class="hint-text">{{ t('share.whatHint') }}</p>
            <label class="checkbox-label bold-label">
              <input type="checkbox" v-model="form.filter.all" />
              {{ t('share.allMarkers') }}
            </label>
          </div>

          <template v-if="!form.filter.all">
            <div v-if="categoriesStore.items.length" class="filter-section" role="group" aria-labelledby="share-categories-label">
              <div id="share-categories-label" class="filter-section-title">{{ t('share.categories') }}</div>
              <label v-for="cat in categoriesStore.items" :key="cat.id" class="checkbox-label">
                <input type="checkbox" :value="cat.id" v-model="form.filter.categories" />
                <span class="color-dot" :style="{ background: cat.color }" />
                {{ cat.name }}
              </label>
            </div>

            <div v-if="collectionsStore.items.length" class="filter-section" role="group" aria-labelledby="share-collections-label">
              <div id="share-collections-label" class="filter-section-title">{{ t('share.collections') }}</div>
              <label v-for="col in collectionsStore.items" :key="col.id" class="checkbox-label">
                <input type="checkbox" :value="col.id" v-model="form.filter.collections" />
                <span class="color-dot" :style="{ background: col.color }" />
                {{ col.name }}
              </label>
            </div>

            <div v-if="personsStore.items.length" class="filter-section" role="group" aria-labelledby="share-persons-label">
              <div id="share-persons-label" class="filter-section-title">{{ t('share.persons') }}</div>
              <label v-for="person in personsStore.items" :key="person.id" class="checkbox-label">
                <input type="checkbox" :value="person.id" v-model="form.filter.persons" />
                <span class="color-dot" :style="{ background: person.color }" />
                {{ person.name }}
              </label>
            </div>

            <p v-if="!form.filter.all && !hasAnyFilter" class="hint-text warning-text">
              {{ t('share.selectOne') }}
            </p>
          </template>

          <div class="field">
            <label class="checkbox-label">
              <input type="checkbox" v-model="usePassword" />
              {{ t('share.usePassword') }}
            </label>
            <div v-if="usePassword" class="password-input-row">
              <input
                v-model="form.password"
                :type="showPw ? 'text' : 'password'"
                :placeholder="t('share.passwordMin', { n: PASSWORD_MIN })"
                autocomplete="new-password"
                :aria-label="t('login.password')"
                class="pw-input"
              />
              <button type="button" class="icon-btn" :aria-label="showPw ? t('login.hidePassword') : t('login.showPassword')" @click="showPw = !showPw">
                <AppIcon :name="showPw ? 'eyeOff' : 'eye'" />
              </button>
            </div>
            <p v-if="editingLink && editingLink.hasPassword && !usePassword" class="hint-text">
              {{ t('share.passwordRemoved') }}
            </p>
          </div>

          <div class="field">
            <label for="share-expires">{{ t('share.expiry') }} <span class="optional">{{ t('share.optional') }}</span></label>
            <input id="share-expires" v-model="form.expiresAt" type="date" :min="form.expiresAt && form.expiresAt < todayStr ? undefined : todayStr" />
          </div>

          <p v-if="error" class="error">{{ error }}</p>

          <div class="modal-actions">
            <button type="button" class="btn-secondary" @click="cancelForm">{{ createdToken ? t('share.done') : t('cancel') }}</button>
            <button type="submit" class="btn-primary" :disabled="saving || (!form.filter.all && !hasAnyFilter)">
              {{ saving ? '…' : editingLink ? t('share.saveChanges') : t('share.create') }}
            </button>
          </div>

          <div v-if="createdToken" class="created-link-box">
            <p id="share-created-label" class="created-label">{{ t('share.createdLabel') }}</p>
            <div class="created-url-row">
              <input readonly :value="shareUrl(createdToken)" class="url-input" aria-labelledby="share-created-label" />
              <button type="button" class="icon-btn" :title="copied === createdToken ? t('share.copied') : t('share.copy')" :aria-label="t('share.copyLink')" @click="copyLink(createdToken)">
                <AppIcon :name="copied === createdToken ? 'check' : 'copy'" />
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import AppIcon from './AppIcon.vue'
import { useShareLinksStore } from '../stores/shareLinks.js'
import { useCategoriesStore } from '../stores/categories.js'
import { useCollectionsStore } from '../stores/collections.js'
import { usePersonsStore } from '../stores/persons.js'
import { useDialog } from '../composables/useDialog.js'
import { copyText } from '../utils/clipboard.js'
import { t, lang } from '../i18n.js'

const emit = defineEmits(['close'])

const store = useShareLinksStore()
const categoriesStore = useCategoriesStore()
const collectionsStore = useCollectionsStore()
const personsStore = usePersonsStore()

const showForm = ref(false)
const editingLink = ref(null)
const saving = ref(false)
const deleting = ref(null)
const error = ref(null)
const copied = ref(null)
const createdToken = ref(null)
const usePassword = ref(false)
const showPw = ref(false)

const PASSWORD_MIN = 6
const listError = ref(null)

// Expiry dates are picked in local time and stored as the end of that local day.
const localDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const isDateOnly = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value)
const parseLocalDay = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d) }
const endOfLocalDay = (day) => { const date = parseLocalDay(day); date.setHours(23, 59, 59, 999); return date.toISOString() }
const todayStr = localDay(new Date())

const defaultForm = () => ({
  name: '',
  password: '',
  expiresAt: '',
  filter: { all: false, categories: [], collections: [], persons: [], markers: [] },
})
const form = ref(defaultForm())

const hasAnyFilter = computed(() =>
  form.value.filter.categories.length > 0 ||
  form.value.filter.collections.length > 0 ||
  form.value.filter.persons.length > 0
)

watch(usePassword, (val) => { if (!val) form.value.password = '' })

// The open form as it was when opened (or last saved); any difference is unsaved.
let formSnapshot = null
const formKey = () => JSON.stringify([form.value, usePassword.value])
function takeSnapshot() { formSnapshot = formKey() }
const isDirty = () => showForm.value && formSnapshot !== null && formKey() !== formSnapshot
const dialogEl = ref(null)
const { requestClose, confirmLeave, onOverlayMousedown, onOverlayClick } = useDialog(dialogEl, { close: () => emit('close'), isDirty })

onMounted(async () => {
  try { await store.fetch() } catch (err) { listError.value = err.message }
})

function shareUrl(token) {
  return `${window.location.origin}/share/${token}`
}

function formatDate(value) {
  return (isDateOnly(value) ? parseLocalDay(value) : new Date(value)).toLocaleDateString(lang.value, { year: 'numeric', month: 'short', day: 'numeric' })
}

function isExpired(link) {
  if (!link.expiresAt) return false
  const end = isDateOnly(link.expiresAt) ? endOfLocalDay(link.expiresAt) : link.expiresAt
  return new Date(end) < new Date()
}

async function copyLink(token) {
  listError.value = null
  try {
    await copyText(shareUrl(token))
  } catch {
    const message = t('share.copyManually', { url: shareUrl(token) })
    if (showForm.value) error.value = message
    else listError.value = message
    return
  }
  copied.value = token
  setTimeout(() => { copied.value = null }, 2000)
}

function openCreateForm() {
  editingLink.value = null
  form.value = defaultForm()
  usePassword.value = false
  showPw.value = false
  error.value = null
  createdToken.value = null
  showForm.value = true
  takeSnapshot()
}

function editLink(link) {
  editingLink.value = link
  form.value = {
    name: link.name || '',
    password: '',
    expiresAt: !link.expiresAt ? '' : isDateOnly(link.expiresAt) ? link.expiresAt : localDay(new Date(link.expiresAt)),
    filter: {
      all: link.filter.all,
      categories: [...link.filter.categories],
      collections: [...link.filter.collections],
      persons: [...link.filter.persons],
      markers: [...(link.filter.markers || [])],
    },
  }
  usePassword.value = link.hasPassword
  showPw.value = false
  error.value = null
  createdToken.value = null
  showForm.value = true
  takeSnapshot()
}

function cancelForm() {
  if (!confirmLeave()) return
  showForm.value = false
  editingLink.value = null
  createdToken.value = null
}

async function save() {
  error.value = null
  if (!form.value.filter.all && !hasAnyFilter.value) {
    error.value = t('share.needFilter')
    return
  }
  if (usePassword.value && !editingLink.value && !form.value.password) {
    error.value = t('share.needPassword')
    return
  }
  if (usePassword.value && form.value.password && [...form.value.password].length < PASSWORD_MIN) {
    error.value = t('share.passwordShort', { n: PASSWORD_MIN })
    return
  }

  saving.value = true
  try {
    const payload = {
      name: form.value.name || null,
      filter: form.value.filter,
      expiresAt: form.value.expiresAt ? endOfLocalDay(form.value.expiresAt) : null,
    }
    if (usePassword.value && form.value.password) {
      payload.password = form.value.password
    } else if (!usePassword.value && editingLink.value?.hasPassword) {
      payload.removePassword = true
    }

    if (editingLink.value) {
      await store.update(editingLink.value.token, payload)
      showForm.value = false
      editingLink.value = null
    } else {
      const created = await store.create(payload)
      createdToken.value = created.token
      // Further saves edit the new link instead of creating another one.
      editingLink.value = created
      form.value.password = ''
      usePassword.value = !!created.hasPassword
      takeSnapshot()
    }
  } catch (err) {
    error.value = err.message
  } finally {
    saving.value = false
  }
}

async function deleteLink(token) {
  if (!confirm(t('share.deleteConfirm'))) return
  deleting.value = token
  listError.value = null
  try {
    await store.remove(token)
  } catch (err) {
    listError.value = err.message
  } finally {
    deleting.value = null
  }
}
</script>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 3000;
}

.modal {
  background: var(--surface);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  width: 420px;
  max-width: calc(100vw - 32px);
  max-height: 90vh;
  max-height: calc(100dvh - 32px);
  display: flex;
  flex-direction: column;
}
.modal:focus { outline: none; }

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px 12px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

h2 { font-size: 16px; font-weight: 700; }

.close-btn {
  background: none;
  color: var(--text-2);
  padding: 4px 8px;
  border-radius: 4px;
}
.close-btn:hover { background: var(--surface-2); }

.modal-body {
  overflow-y: auto;
  padding: 16px 20px 20px;
  flex: 1;
}

form { display: flex; flex-direction: column; gap: 0; }

.field { margin-bottom: 14px; }

.empty-state {
  text-align: center;
  padding: 24px 0 8px;
  color: var(--text-2);
  font-size: 13px;
}

.link-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}
.link-row:last-of-type { border-bottom: none; }

.link-info { flex: 1; min-width: 0; }

.link-name {
  font-size: 14px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lock-icon { color: var(--text-2); flex-shrink: 0; }

.link-row.expired .link-name { color: var(--text-2); }

.expired-badge {
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 12%, var(--surface));
  border-radius: 4px;
  padding: 1px 5px;
  flex-shrink: 0;
}

.link-meta { font-size: 12px; color: var(--text-2); margin-top: 2px; }

.link-actions { display: flex; gap: 4px; flex-shrink: 0; }

.icon-btn {
  background: none;
  border: none;
  box-shadow: none;
  color: var(--text-2);
  padding: 5px 6px;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
}
.icon-btn:hover { background: var(--surface-2); color: var(--text); }
.icon-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.edit-btn:hover { color: var(--accent); }
.danger-btn:hover { color: var(--danger); background: color-mix(in srgb, var(--danger) 10%, var(--surface)); }

.create-btn-row {
  padding-top: 14px;
  display: flex;
  justify-content: flex-end;
}

.filter-section { margin-bottom: 12px; }

.filter-section-title {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-2);
  margin-bottom: 6px;
}

.checkbox-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  cursor: pointer;
  padding: 2px 0;
}
.checkbox-label input[type="checkbox"] { width: 14px; height: 14px; cursor: pointer; flex-shrink: 0; }

.bold-label { font-weight: 600; }

.color-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
  display: inline-block;
}

.optional { font-size: 11px; color: var(--text-2); font-weight: 400; }

.hint-text { font-size: 11px; color: var(--text-2); margin-top: 5px; }
.warning-text { color: var(--danger); }

.password-input-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}
.pw-input { flex: 1; }

.error { color: var(--danger); font-size: 13px; margin-bottom: 10px; }

.modal-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 4px;
}

.btn-primary {
  background: var(--accent);
  color: var(--accent-text);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.btn-primary:hover:not(:disabled) { background: var(--accent-hover); }
.btn-primary:disabled { opacity: 0.5; cursor: not-allowed; }

.btn-secondary { background: var(--surface-2); color: var(--text); border: 1px solid var(--border); }
.btn-secondary:hover { background: var(--border); }

.created-link-box {
  margin-top: 16px;
  padding: 12px 14px;
  background: color-mix(in srgb, var(--accent) 8%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--accent) 25%, var(--border));
  border-radius: var(--radius);
}

.created-label { font-size: 12px; font-weight: 600; color: var(--accent); margin-bottom: 6px; }

.created-url-row { display: flex; gap: 6px; align-items: center; }

.url-input {
  flex: 1;
  font-size: 12px;
  font-family: monospace;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 6px 8px;
}

@media (max-width: 640px) {
  .overlay { align-items: flex-end; }
  .modal {
    width: 100vw;
    max-width: 100vw;
    max-height: 85vh;
    border-radius: 16px 16px 0 0;
  }
  .modal-header { padding-top: 16px; }
}
</style>
