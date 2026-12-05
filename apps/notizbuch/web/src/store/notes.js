// The notes and their files, offline first: the kit's engine (kit/offline.js) keeps them on
// the device and in step with the server; this file is what Notizbuch does with them. Files
// picked on the device wait in their own local store ("uploads") and go up after the notes,
// once their note is on the server. How the server merges is in server/notes.js.

import { computed } from 'vue';
import { api, ApiError, session } from '../api.js';
import { t } from '../i18n.js';
import { showToast } from '../util.js';
import { createOffline } from '../kit/offline.js';
import { createAreas } from '../kit/areas.js';
import { isImage, prepareFile } from '../lib/files.js';
import { readTakeout } from '../lib/keep.js';
import { readMarkdownImport } from '../lib/mdimport.js';

// A note's colours ('' is none). The server checks against the same list (server/notes.js);
// style.css has a light and a dark shade of each.
export const NOTE_COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'darkblue', 'purple', 'pink', 'brown', 'grey'];

const uploads = new Map(); // id → { id, meta, blob }
const blobUrls = new Map();
// The server's limits (server/notes.js)
const MAX_BODY = 500_000;
const MAX_LABELS = 30;

const off = createOffline({
  name: 'notizbuch',
  kinds: { note: 'notes', file: 'files', area: 'areas' },
  // A server that lost notes (a backup put back) gets them back from the device; files only
  // come in by upload, so for those the server's list stands
  sendBack: ['note', 'area'],
  extraStores: ['uploads'],
  async onOpen(local) {
    for (const up of await local.all('uploads')) {
      uploads.set(up.id, up);
      off.state.items.file.set(up.id, { ...up.meta, pending: true });
    }
    off.setExtraPending(uploads.size);
  },
  onClose() {
    uploads.clear();
    for (const url of blobUrls.values()) URL.revokeObjectURL(url);
    blobUrls.clear();
  },
  afterChanges: uploadFiles,
  onAnswer(answer) {
    if (answer.conflicts?.length) showToast(t('sync.conflict', { n: answer.conflicts.length }));
    // Files removed elsewhere (or with their note) leave the service worker's copies too
    forgetCached((answer.items?.file || []).filter((f) => f.purged).map((f) => f.id));
  },
});

// What the pages read (reactive through off.state)
export const store = {
  get ready() { return off.state.ready; },
  get notes() { return off.state.items.note; },
  get files() { return off.state.items.file; },
  get pending() { return off.state.pending; },
  get status() { return off.state.status; },
  get lastSync() { return off.state.lastSync; },
  get settings() { return off.state.settings || { maxFileMb: 25, trashDays: 30 }; },
};

export const { sync, whenReady } = off;

// Areas ("Zuhause", "Arbeit"): groups of labels. This device shows one of them, or all.
// A note is in an area when it has one of its labels.
export const areas = createAreas(off, 'notizbuch');

export function inArea(note, area = areas.current.value) {
  if (!area) return true;
  const members = new Set(area.members.map((l) => l.toLowerCase()));
  return note.labels.some((l) => members.has(l.toLowerCase()));
}

// What a new note starts with in the area shown: its first label, so the note stays in sight
export const areaLabel = () => areas.current.value?.members[0] || '';

const now = () => new Date().toISOString();
const CONTENT = ['title', 'body', 'labels'];

// What the server would refuse is cut here, with a word, so the device's copy stays the server's
function fit(fields) {
  if (typeof fields.body === 'string' && fields.body.length > MAX_BODY) {
    fields.body = fields.body.slice(0, MAX_BODY);
    showToast(t('note.tooLong'));
  }
  if (Array.isArray(fields.labels) && fields.labels.length > MAX_LABELS) {
    fields.labels = fields.labels.slice(0, MAX_LABELS);
    showToast(t('note.tooManyLabels', { n: MAX_LABELS }));
  }
  return fields;
}

// --- notes ---

export function createNote(fields = {}) {
  const at = now();
  const note = { id: crypto.randomUUID(), title: '', body: '', labels: [], color: '', pinned: false, archived_at: null, deleted_at: null, created_at: at, updated_at: at, ...fit({ ...fields }) };
  store.notes.set(note.id, { ...note, seq: 0 });
  const { id, ...patch } = note;
  off.queue('note', store.notes.get(id), patch);
  return store.notes.get(id);
}

export function updateNote(id, changes) {
  const note = store.notes.get(id);
  if (!note) return;
  const patch = fit({ ...changes });
  if (CONTENT.some((key) => key in changes)) patch.updated_at = now();
  Object.assign(note, patch);
  off.queue('note', note, patch);
}

export const pinNote = (id, pinned) => updateNote(id, { pinned });
export const archiveNote = (id, archived) => updateNote(id, { archived_at: archived ? now() : null });
export const trashNote = (id) => updateNote(id, { deleted_at: now(), pinned: false });
export const restoreNote = (id) => updateNote(id, { deleted_at: null });

// Gone for good, with its files
export function purgeNote(id) {
  for (const file of filesOf(id)) dropFile(file.id);
  store.notes.delete(id);
  off.removeLocal('note', id);
  off.queue('note', null, { purge: true }, id);
}

export function isEmpty(note) {
  return !note.title.trim() && !note.body.trim() && !filesOf(note.id).length;
}

// Renames a label (or, with `to` empty, takes it off) in every note that has it
export function renameLabel(from, to) {
  const key = from.toLowerCase();
  for (const note of store.notes.values()) {
    if (!note.labels.some((l) => l.toLowerCase() === key)) continue;
    const labels = note.labels.flatMap((l) => (l.toLowerCase() === key ? (to ? [to] : []) : [l]));
    updateNote(note.id, { labels: labels.filter((l, i) => labels.findIndex((x) => x.toLowerCase() === l.toLowerCase()) === i) });
  }
  // The areas keep the label under its new name
  for (const area of areas.list.value) {
    if (!area.members.some((l) => l.toLowerCase() === key)) continue;
    const members = area.members.flatMap((l) => (l.toLowerCase() === key ? (to ? [to] : []) : [l]));
    areas.update(area.id, { members: members.filter((l, i) => members.findIndex((x) => x.toLowerCase() === l.toLowerCase()) === i) });
  }
}

// --- files ---

const filesByNote = computed(() => {
  const map = new Map();
  for (const file of store.files.values()) {
    if (!map.has(file.note_id)) map.set(file.note_id, []);
    map.get(file.note_id).push(file);
  }
  for (const list of map.values()) list.sort((a, b) => a.created_at.localeCompare(b.created_at));
  return map;
});
export const filesOf = (noteId) => filesByNote.value.get(noteId) || [];

// → how many were added. touch: false leaves the note's "edited" time as it is (an import).
export async function addFiles(noteId, list, { touch = true } = {}) {
  const limit = store.settings.maxFileMb * 1024 * 1024;
  const local = off.local();
  let added = 0;
  for (const original of list) {
    let prepared;
    try {
      prepared = await prepareFile(original);
    } catch {
      showToast(t('files.unreadable', { name: original.name }));
      continue;
    }
    if (!prepared.blob.size) {
      showToast(t('files.empty', { name: original.name }));
      continue;
    }
    if (prepared.blob.size > limit) {
      showToast(t('files.tooLarge', { name: original.name, mb: store.settings.maxFileMb }));
      continue;
    }
    const meta = {
      id: crypto.randomUUID(),
      note_id: noteId,
      name: prepared.name,
      type: prepared.blob.type || 'application/octet-stream',
      size: prepared.blob.size,
      width: prepared.width ?? null,
      height: prepared.height ?? null,
      created_at: now(),
    };
    const up = { id: meta.id, meta, blob: prepared.blob };
    uploads.set(meta.id, up);
    store.files.set(meta.id, { ...meta, pending: true });
    await local?.put('uploads', up);
    added++;
  }
  off.setExtraPending(uploads.size);
  if (touch && store.notes.has(noteId)) updateNote(noteId, { updated_at: now() });
  else off.syncSoon();
  return added;
}

// The service worker keeps files it has shown (sw.js, cache "notizbuch-files"): a file that's
// gone mustn't stay readable there
export function forgetCached(ids) {
  if (!ids.length || !globalThis.caches) return;
  caches.open('notizbuch-files').then((cache) => Promise.all(ids.map((id) => cache.delete(`/files/${id}`)))).catch(() => {});
}

function revokeBlob(id) {
  if (!blobUrls.has(id)) return;
  URL.revokeObjectURL(blobUrls.get(id));
  blobUrls.delete(id);
}

// Off this device; true when the server has it and needs telling
function dropFile(id) {
  store.files.delete(id);
  off.removeLocal('file', id);
  revokeBlob(id);
  forgetCached([id]);
  if (uploads.has(id)) {
    uploads.delete(id);
    off.local()?.remove('uploads', id);
    off.setExtraPending(uploads.size);
    return false;
  }
  return true;
}

export function removeFile(id) {
  if (dropFile(id)) off.queue('file', null, { purge: true }, id);
}

// Where to show a file from: the device itself until it is uploaded
export function fileUrl(file) {
  const up = uploads.get(file.id);
  if (!up) return `/files/${file.id}`;
  if (!blobUrls.has(file.id)) {
    // Opened in a tab, a blob: address runs as part of Notizbuch. So only pictures keep their
    // type; anything else (HTML, SVG) is plain bytes, as the server would send it to download.
    const blob = isImage(up.blob) ? up.blob : new Blob([up.blob], { type: 'application/octet-stream' });
    blobUrls.set(file.id, URL.createObjectURL(blob));
  }
  return blobUrls.get(file.id);
}

// After the notes went out (kit/offline.js): the files picked on this device. Their note has
// to be on the server first. True when something went up (then the engine pulls once more).
async function uploadFiles({ local, isOwner, requeue }) {
  let uploaded = false;
  for (const up of [...uploads.values()]) {
    if (!isOwner()) return false;
    if (!uploads.has(up.id)) continue; // removed meanwhile
    const note = store.notes.get(up.meta.note_id);
    if (!note) {
      // Its note is gone for good (deleted on another device): the file can't go up any more
      dropFile(up.id);
      continue;
    }
    if (!note.seq) {
      // Still in the outbox (made a moment ago): next round. Otherwise its note never made it.
      if (off.isQueued('note', note.id)) requeue();
      continue;
    }
    const { meta } = up;
    const query = new URLSearchParams({ note: meta.note_id, name: meta.name });
    if (meta.width) query.set('width', meta.width);
    if (meta.height) query.set('height', meta.height);
    try {
      const file = await api(`/files/${up.id}?${query}`, { method: 'PUT', raw: up.blob });
      if (!isOwner()) return false;
      uploaded = true;
      if (!uploads.has(up.id)) {
        // Removed while it was going up: now the server has it, so it has to be told
        off.queue('file', null, { purge: true }, up.id);
        continue;
      }
      uploads.delete(up.id);
      await local.remove('uploads', up.id);
      if (store.files.has(up.id)) {
        store.files.set(up.id, file);
        off.putLocal('file', file);
      }
      revokeBlob(up.id);
    } catch (err) {
      // The server won't take it (too large, note gone): waiting won't change that
      if (!(err instanceof ApiError) || ![400, 413].includes(err.status)) throw err;
      showToast(t(err.status === 413 ? 'files.tooLarge' : err.code === 'storage_full' ? 'files.storageFull' : 'files.notTaken', { name: meta.name, mb: store.settings.maxFileMb }));
      dropFile(up.id);
    }
  }
  off.setExtraPending(uploads.size);
  return uploaded;
}

// --- importing from Google Keep ---

// files: what was picked (Takeout ZIPs, or the notes' JSON files and pictures; see lib/keep.js).
// The notes are added like any others: on this device first, then synced, their pictures
// uploaded after them. A note that's here already (imported before) is left as it is, so
// importing again only brings what's new. Keep's trash is left out.
// onProgress(done, total) → { added, existing, trashed, files, missing, unreadable: [names] }
export async function importKeep(files, onProgress) {
  const { notes, unreadable } = await readTakeout(files, { owner: String(session.user?.id ?? '') });
  const result = { added: 0, existing: 0, trashed: 0, files: 0, missing: 0, unreadable, found: notes.length };
  for (const [i, note] of notes.entries()) {
    onProgress?.(i, notes.length);
    if (note.trashed) {
      result.trashed++;
      continue;
    }
    if (store.notes.has(note.fields.id)) {
      result.existing++;
      continue;
    }
    createNote(note.fields);
    result.added++;
    result.missing += note.missing;
    const picked = [];
    for (const file of note.files) {
      try {
        picked.push(new File([await file.open()], file.name, { type: file.type }));
      } catch {
        result.missing++;
      }
    }
    if (picked.length) result.files += await addFiles(note.fields.id, picked, { touch: false });
  }
  onProgress?.(notes.length, notes.length);
  return result;
}

// --- reading a picture or PDF with Claude (server/read.js) ---

// Only pictures and PDFs, once uploaded, and only when the server has a key (GET /api/settings)
export const canReadWithAi = (file) => Boolean(store.settings.ai) && !file.pending && (isImage(file) || file.type === 'application/pdf');

// mode: 'text' (what it says) or 'summary'. The answer goes under the note's text; → the body
// from before, for undo. Throws the ApiError (ai_off, ai_declined, ai_failed, too_large, …).
export async function readWithAi(file, mode) {
  const { text } = await api(`/read/${file.id}`, { method: 'POST', body: { mode } });
  const note = store.notes.get(file.note_id);
  if (!note || note.deleted_at) return null;
  const before = note.body;
  updateNote(note.id, { body: before.trim() ? `${before.trimEnd()}

${text}` : text });
  return before;
}

// --- importing Markdown (.md files or a Notizbuch export ZIP) ---

export async function importMarkdown(files, onProgress) {
  const { notes, unreadable } = await readMarkdownImport(files);
  const result = { added: 0, existing: 0, files: 0, missing: 0, unreadable, found: notes.length };
  const live = [...store.notes.values()].filter((n) => !n.deleted_at);
  for (const [i, note] of notes.entries()) {
    onProgress?.(i, notes.length);
    const { fields } = note;
    const duplicate = live.some((n) =>
      n.title === fields.title
      && n.body === fields.body
      && (!note.hasFrontMatterCreated || n.created_at === fields.created_at),
    );
    if (duplicate) {
      result.existing++;
      continue;
    }
    const created = createNote(fields);
    live.push(created);
    result.added++;
    const picked = [];
    for (const file of note.files) {
      try {
        picked.push(new File([await file.open()], file.name, { type: file.type }));
      } catch {
        result.missing++;
      }
    }
    if (picked.length) result.files += await addFiles(created.id, picked, { touch: false });
  }
  onProgress?.(notes.length, notes.length);
  return result;
}

// --- reading ---

// Which notes each list shows
export const IN_LIST = {
  notes: (n) => !n.deleted_at && !n.archived_at,
  archive: (n) => !n.deleted_at && n.archived_at,
  trash: (n) => n.deleted_at,
};

// The labels on some notes, in alphabetical order: [[label, count]]. With an area shown, only
// the area's own labels (its notes may have others too).
export function countLabels(notes, area = areas.current.value) {
  const counts = new Map();
  for (const n of notes) for (const l of n.labels) counts.set(l, (counts.get(l) || 0) + 1);
  if (area) {
    const members = new Set(area.members.map((l) => l.toLowerCase()));
    for (const l of counts.keys()) if (!members.has(l.toLowerCase())) counts.delete(l);
  }
  return [...counts].sort((a, b) => a[0].localeCompare(b[0], undefined, { sensitivity: 'base', numeric: true }));
}

// Labels on the notes that aren't in the trash, in alphabetical order: [[label, count]]
export const labelCounts = computed(() => {
  const counts = new Map();
  for (const note of store.notes.values()) {
    if (note.deleted_at) continue;
    for (const label of note.labels) counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].sort((a, b) => a[0].localeCompare(b[0], undefined, { sensitivity: 'base', numeric: true }));
});
