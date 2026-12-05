// What you do with a post: read, read later, hide. The post object changes at once (so every
// list showing it follows), the server is told, and the toast offers to undo it.
import { ref, shallowRef } from 'vue';
import { api } from './api.js';
import { t } from './i18n.js';
import { handOff, hasApp } from './kit/links.js';
import { errorText, openSheet, showToast } from './util.js';

// The post (or posts) that changed last, for lists showing another copy of it (see sameArticle)
export const lastChange = shallowRef(null);

// Goes up after every change the server took (also "read up to here" and its undo),
// so pages can fetch their counts and progress bars again
export const changeCount = ref(0);

// Copies one or more changes into the matching posts of a list
export function sameArticle(list, changed) {
  if (!changed) return;
  const items = Array.isArray(changed) ? changed : [changed];
  for (const item of items) {
    const mine = list.find((a) => a.id === item.id);
    if (mine && mine !== item) Object.assign(mine, { read_at: item.read_at, starred: item.starred, ignored: item.ignored });
  }
}

export const changesMade = () => changeCount.value++;

async function patch(article, changes) {
  const before = { read_at: article.read_at, starred: article.starred, ignored: article.ignored };
  if ('read' in changes) article.read_at = changes.read ? new Date().toISOString() : null;
  if ('starred' in changes) article.starred = changes.starred ? 1 : 0;
  if ('ignored' in changes) article.ignored = changes.ignored ? 1 : 0;
  try {
    Object.assign(article, await api(`/articles/${article.id}`, { method: 'PATCH', body: changes }));
    lastChange.value = { ...article };
    changesMade();
  } catch (err) {
    Object.assign(article, before);
    showToast(errorText(err));
    throw err;
  }
}

export async function setRead(article, read) {
  await patch(article, { read });
  showToast(t(read ? 'article.markedRead' : 'article.markedUnread'), { label: t('undo'), run: () => patch(article, { read: !read }) });
}

export async function setLater(article, starred) {
  await patch(article, { starred });
  if (starred) showToast(t('article.savedLater'));
}

// Unread posts in a visible list that are this article or older (according to list order).
export function olderInList(article, all = [], order = 'asc') {
  const idx = all.findIndex((a) => a.id === article.id);
  if (idx < 0) return [];
  const slice = order === 'desc' ? all.slice(idx) : all.slice(0, idx + 1);
  return slice.filter((a) => !a.ignored && !a.read_at);
}

// Marks only this article and older unread posts within the given visible list (used on Home).
export async function readOlderInList(article, all = [], order = 'asc') {
  const targets = olderInList(article, all, order);
  if (!targets.length) return;
  const ids = targets.map((a) => a.id);
  await api('/read-many', { method: 'POST', body: { ids, read: true } });
  const now = new Date().toISOString();
  for (const a of targets) a.read_at = now;
  lastChange.value = targets.map((a) => ({ ...a }));
  changesMade();
  showToast(t('article.olderDone', { n: ids.length }), {
    label: t('undo'),
    run: async () => {
      await api('/read-many', { method: 'POST', body: { ids, read: false } });
      for (const a of targets) a.read_at = null;
      lastChange.value = targets.map((a) => ({ ...a }));
      changesMade();
    },
  });
}

// all: every post object on the page, so the older ones tick off as well
export async function readOlder(article, all = []) {
  const { ids } = await api(`/articles/${article.id}/read-older`, { method: 'POST' });
  const now = new Date().toISOString();
  const changed = all.filter((a) => ids.includes(a.id) && !a.read_at);
  for (const a of changed) a.read_at = now;
  lastChange.value = changed.map((a) => ({ ...a }));
  changesMade();
  showToast(t('article.olderDone', { n: ids.length }), {
    label: t('undo'),
    run: async () => {
      await api('/read-many', { method: 'POST', body: { ids, read: false } });
      for (const a of changed) a.read_at = null;
      lastChange.value = changed.map((a) => ({ ...a }));
      changesMade();
    },
  });
}

export async function hide(article) {
  await patch(article, { ignored: true });
  showToast(t('article.hidden'), { label: t('undo'), run: () => patch(article, { ignored: false }) });
}

export async function unhide(article) {
  await patch(article, { ignored: false });
  showToast(t('article.unhidden'), { label: t('undo'), run: () => patch(article, { ignored: true }) });
}

export function sendToApp(appId, article, blogName = article.blog_name || '') {
  const text = [blogName, article.url].filter(Boolean).join('\n');
  const url = article.blog_id ? `${window.location.origin}/blog/${article.blog_id}` : window.location.origin;
  return handOff(appId, '/new', {
    title: article.title,
    text,
    from: { app: 'backlog', url },
  });
}

export function moreActions(article, options = {}) {
  const opts = Array.isArray(options) ? { all: options } : options;
  const { all = [], scope = 'blog', order = 'asc', blogName = article.blog_name || '' } = opts;

  const handoffs = [];
  if (hasApp('notizbuch')) handoffs.push({ label: t('article.toNotizbuch'), run: () => sendToApp('notizbuch', article, blogName) });
  if (hasApp('todo')) handoffs.push({ label: t('article.toTodo'), run: () => sendToApp('todo', article, blogName) });

  if (article.ignored) {
    openSheet(article.title, [
      { label: t('article.unhide'), primary: true, run: () => unhide(article) },
      ...handoffs,
    ]);
    return;
  }

  const actions = [
    { label: article.read_at ? t('article.markUnread') : t('article.markRead'), run: () => setRead(article, !article.read_at) },
    { label: article.starred ? t('article.unlater') : t('article.later'), run: () => setLater(article, !article.starred) },
  ];

  if (scope === 'list') {
    const targets = olderInList(article, all, order);
    const olderCount = targets.filter((a) => a.id !== article.id).length;
    if (olderCount > 0) {
      actions.push({ label: t('article.olderList', { n: olderCount }), run: () => readOlderInList(article, all, order) });
    }
  } else {
    actions.push({ label: t('article.older'), run: () => readOlder(article, all) });
  }

  actions.push(...handoffs);
  actions.push({ label: t('article.hide'), run: () => hide(article) });
  openSheet(article.title, actions);
}

// --- "Finished reading?" when you come back from a post ---

const KEY = 'backlog-open';

// Opening a post (it opens in a new tab or the browser): remember it for when you come back
export function rememberOpen(article) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ id: article.id, title: article.title, at: Date.now() }));
  } catch {
    // no storage: no question afterwards
  }
}

export async function askAboutOpened() {
  let pending;
  try {
    pending = JSON.parse(localStorage.getItem(KEY));
  } catch {
    return;
  }
  if (!pending || document.visibilityState !== 'visible') return;
  if (Date.now() - pending.at < 15_000) return; // back too fast to have read it
  localStorage.removeItem(KEY);
  if (Date.now() - pending.at > 24 * 3600_000) return;
  let article;
  try {
    article = await api(`/articles/${pending.id}`);
  } catch {
    return; // gone, or offline: nothing to ask
  }
  if (article.read_at) return;
  openSheet(t('article.finished', { title: article.title }), [
    { label: t('article.finishedYes'), primary: true, run: () => setRead(article, true) },
    { label: t('article.later'), run: () => setLater(article, true) },
  ]);
}
