// Turns each app's answer to /api/link/today (passed on by Start's server as it came) into the
// rows of its card. Every app has its own shape (its README); here they all become
//   { key, title, detail, when, href, image, imageWide, cover, icon, overdue, prio, progress, tick }
// (cover: the row has a cover, an empty one in its place when the app has none; tick: the
// row can be ticked off from here, its id)
// plus a count for the card's head. Addresses inside the answers are the app's own paths:
// they get the app's public address from HOMESTACK_APPS in front, or no link without one.

import { t } from './i18n.js';
import { relativeDay } from './kit/util.js';

const link = (base, path) => (base && typeof path === 'string' && path.startsWith('/') ? `${base}${path}` : null);
const list = (v) => (Array.isArray(v) ? v : []);
const time = (hhmm) => (typeof hhmm === 'string' ? hhmm.slice(0, 5) : '');
// "heute", "morgen", "in 3 Tagen" (kit/util.js)
const day = (iso, today) => (iso ? relativeDay(iso, today) : '');
// Work mode asked for an area the app doesn't have: it sent everything, and says so
const areaNote = (data) => (typeof data.area_missing === 'string' ? t('today.areaMissing', { area: data.area_missing }) : '');

const BUILD = {
  todo(data, base, today) {
    const rows = list(data.tasks).map((x) => {
      const overdue = Boolean(x.due_date && x.due_date < today);
      return {
        key: x.id,
        title: x.title,
        detail: x.list || '',
        when: overdue ? day(x.due_date, today) : time(x.due_time) || t('today.noTime'),
        overdue,
        prio: x.priority > 0 ? '!'.repeat(Math.min(3, x.priority)) : '',
        href: link(base, x.path),
        tick: x.id,
      };
    });
    const overdue = Number(data.overdue) || 0;
    const total = overdue + (Number(data.today) || 0);
    return {
      rows,
      more: Math.max(0, total - rows.length),
      count: overdue ? t('today.overdue', { n: overdue }) : total ? t('today.dueToday', { n: total }) : '',
      countOverdue: overdue > 0,
      note: data.user === false ? t('today.noUser') : areaNote(data),
    };
  },

  notizbuch(data, base) {
    const rows = list(data.notes).map((n) => ({
      key: n.id,
      title: n.title || n.snippet || t('today.untitled'),
      detail: n.title ? n.snippet : '',
      when: n.checks ? `${n.checks.done}/${n.checks.total}` : '',
      href: link(base, n.path),
      icon: 'pin',
    }));
    return { rows, more: Math.max(0, (Number(data.pinned) || 0) - rows.length), note: areaNote(data) };
  },

  stammtisch(data, base, today) {
    const events = list(data.events).map((e) => ({
      key: `e${e.id}`,
      sort: `${e.date} ${e.time || ''}`,
      title: e.title,
      detail: list(e.people).join(', '),
      when: [day(e.date, today), time(e.time)].filter(Boolean).join(', '),
      href: link(base, e.path),
      icon: 'users',
    }));
    const birthdays = list(data.birthdays).map((b) => ({
      key: `b${b.id}`,
      sort: `${b.date}`,
      title: b.name,
      detail: b.age ? `${t('today.birthday')}, ${t('today.turns', { age: b.age })}` : t('today.birthday'),
      when: day(b.date, today),
      href: link(base, b.path),
      icon: 'cake',
    }));
    return { rows: [...events, ...birthdays].sort((a, b) => a.sort.localeCompare(b.sort)) };
  },

  watchlist(data, base, today) {
    return {
      rows: list(data.episodes).map((e) => ({
        key: `${e.show_id}-${e.season}-${e.episode}`,
        title: e.show,
        detail: [t('today.episode', { s: e.season, e: e.episode }), e.title].filter(Boolean).join(' · '),
        when: e.aired && e.air_date < today ? t('today.new') : day(e.air_date, today),
        href: link(base, e.path),
        image: link(base, e.poster),
        cover: true,
      })),
    };
  },

  regal(data, base) {
    return {
      rows: list(data.books).map((b) => {
        // progress: { percent, chapter, chapters } (chapters only with a Lesehilfe), or null
        const p = b.progress || {};
        const authors = Array.isArray(b.authors) ? b.authors.join(', ') : b.authors || '';
        const where = p.chapters && p.chapter ? t('today.chapter', { c: p.chapter, n: p.chapters }) : Number.isFinite(p.percent) ? t('today.percent', { p: Math.round(p.percent) }) : '';
        const detail = [authors, where].filter(Boolean).join(' · ');
        const progress = Number.isFinite(p.percent) ? Math.min(1, Math.max(0, p.percent / 100)) : null;
        return { key: b.id, title: b.title, detail, progress, href: link(base, b.path), image: link(base, b.cover), cover: true };
      }),
    };
  },

  checkpoint(data, base, today) {
    return {
      rows: list(data.games).map((g) => ({
        key: g.id,
        title: g.name,
        detail: g.last_played ? t('today.lastPlayed', { when: day(g.last_played, today) }) : '',
        href: link(base, g.path),
        image: link(base, g.cover),
        imageWide: true,
        cover: true,
      })),
    };
  },
};

// section: { app, data } or { app, error } → { rows, more, count, countOverdue, note } (rows may be empty)
export function cardFor(section, base, today) {
  const build = BUILD[section.app];
  if (!build || !section.data) return { rows: [] };
  return { more: 0, count: '', note: '', ...build(section.data, base, today) };
}
