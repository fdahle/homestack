// Turns each app's answer to /api/link/today (passed on by Start's server as it came) into the
// rows of its card. Every app has its own shape (its README); here they all become
//   { key, title, detail, when, href, image, imageWide, cover, icon, overdue, prio, progress, tick, gift, page, settle }
// (cover: the row has a cover, an empty one in its place when the app has none; tick: the
// row can be ticked off from here, its id; page: a book's page can be set from here; settle: a
// past plan can be answered from here, its id)
// plus a count for the card's head. Addresses inside the answers are the app's own paths:
// they get the app's public address from HOMESTACK_APPS in front, or no link without one.

import { lang, t } from './i18n.js';
import { relativeDay } from './kit/util.js';

const link = (base, path) => (base && typeof path === 'string' && path.startsWith('/') ? `${base}${path}` : null);
// A post's own address (Backlog): only http(s)
const outside = (url) => (typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null);
// "5. Dez." (a trip's end)
const shortDate = (iso) => new Intl.DateTimeFormat(lang.value, { day: 'numeric', month: 'short' }).format(new Date(`${iso}T12:00`));
const list = (v) => (Array.isArray(v) ? v : []);
const time = (hhmm) => (typeof hhmm === 'string' ? hhmm.slice(0, 5) : '');
// "heute", "morgen", "in 3 Tagen" (kit/util.js)
const day = (iso, today) => (iso ? relativeDay(iso, today) : '');
// Work mode asked for an area the app doesn't have: it sent everything, and says so
const areaNote = (data) => (typeof data.area_missing === 'string' ? t('today.areaMissing', { area: data.area_missing }) : '');

const BUILD = {
  // Today's appointments still to come, then tomorrow's (Calendar's calendars, for the mode).
  // A meeting opens its call; the rest open in Calendar on that day (path; older versions send none)
  calendar(data, base, today) {
    const time = (stamp) => (stamp.length > 10 ? stamp.slice(11, 16) : '');
    const rows = list(data.events).map((e) => {
      const day0 = String(e.start).slice(0, 10);
      const on = day0 < today ? today : day0;
      const span = e.all_day ? t('today.allDay') : `${time(e.start)}–${String(e.end).slice(0, 10) === day0 ? time(e.end) : '…'}`;
      return {
        key: e.uid,
        title: e.title,
        detail: e.location || '',
        when: on === today ? span : `${day(on, today)}, ${span}`,
        href: outside(e.meeting) || link(base, e.path) || base,
        icon: e.meeting ? 'video' : 'calendar',
      };
    });
    return { rows, more: Number(data.more) || 0 };
  },

  todo(data, base, today) {
    const rows = list(data.tasks).map((x) => {
      // Past its deadline (To-do says so; an older To-do had only the due date)
      const overdue = typeof x.overdue === 'boolean' ? x.overdue : Boolean(x.due_date && x.due_date < today);
      const late = overdue ? x.deadline || x.due_date : x.due_date && x.due_date < today ? x.due_date : null;
      return {
        key: x.id,
        title: x.title,
        detail: x.list || '',
        when: late ? day(late, today) : time(x.due_time) || t('today.noTime'),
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

  contacts(data, base, today) {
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
      // A gift can go to To-do (HomeView, when To-do is there): the friend and the day
      gift: { id: b.id, name: b.name, date: b.date },
    }));
    // Plans whose day has passed and nobody said whether they happened: answered from here
    // (HomeView, settle), and before everything else
    const open = list(data.open).map((e) => ({
      key: `o${e.id}`,
      title: e.title,
      detail: [t('today.didItHappen'), list(e.people).join(', ')].filter(Boolean).join(' · '),
      when: day(e.end_date || e.date, today),
      href: link(base, e.path),
      icon: 'users',
      settle: e.id,
    }));
    return { rows: [...open, ...[...events, ...birthdays].sort((a, b) => a.sort.localeCompare(b.sort))] };
  },

  // The family's birthdays and anniversaries (Stammbaum); birthdays can also create a gift task in To-do
  stammbaum(data, base, today) {
    const birthdays = list(data.birthdays).map((b) => ({
      key: `b${b.id}`,
      sort: b.date,
      title: b.name,
      detail: b.age ? `${t('today.birthday')}, ${t('today.turns', { age: b.age })}` : t('today.birthday'),
      when: day(b.date, today),
      href: link(base, b.path),
      icon: 'cake',
      gift: { id: b.id, name: b.name, date: b.date },
    }));
    const anniversaries = list(data.anniversaries).map((a) => ({
      key: `a${a.id}`,
      sort: a.date,
      title: a.names,
      detail: t(a.kind === 'married' ? 'today.wedding' : 'today.together', { n: a.years }),
      when: day(a.date, today),
      href: link(base, a.path),
      icon: 'heart',
    }));
    return { rows: [...birthdays, ...anniversaries].sort((a, b) => a.sort.localeCompare(b.sort)) };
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
        // An aired one can be ticked seen from here
        tick: e.aired && Number.isInteger(e.id) ? e.id : null,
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
        // page: the page can be set from here (HomeView), with the book's page count when known
        const page = Number.isInteger(b.id) ? { id: b.id, page: Number.isInteger(b.page) ? b.page : null, pages: Number.isInteger(b.pages) ? b.pages : null } : null;
        return { key: b.id, title: b.title, detail, progress, href: link(base, b.path), image: link(base, b.cover), cover: true, page };
      }),
    };
  },

  fernweh(data, base, today) {
    const trips = list(data.trips).map((c) => ({
      key: `c${c.id}`,
      title: c.name,
      detail: Number(c.places) ? t('today.places', { n: c.places }) : '',
      when: c.start_date <= today ? t('today.until', { date: shortDate(c.end_date || c.start_date) }) : day(c.start_date, today),
      href: link(base, c.path),
      icon: 'map',
    }));
    const planned = list(data.planned).map((m) => ({
      key: `m${m.id}`,
      title: m.label || m.address || t('today.untitled'),
      detail: m.label ? m.address : '',
      when: day(m.planned_at, today),
      href: link(base, m.path),
      icon: 'flag',
    }));
    return { rows: [...trips, ...planned] };
  },

  stapel(data, base) {
    const rows = list(data.next).map((i) => ({
      key: i.id,
      title: i.series,
      detail: [i.number && `#${i.number}`, i.title].filter(Boolean).join(' · '),
      href: link(base, i.path),
      image: link(base, i.cover),
      cover: true,
      tick: i.id,
    }));
    const unread = Number(data.unread_owned) || 0;
    return { rows, count: unread ? t('today.unreadOwned', { n: unread }) : '' };
  },

  backlog(data, base, today) {
    const row = (p, extra) => ({ key: p.id, title: p.title, detail: p.blog, href: outside(p.url), tick: p.id, ...extra });
    const next = data.next && typeof data.next === 'object' ? [row(data.next, { detail: [t('today.continue'), data.next.blog].filter(Boolean).join(' · ') })] : [];
    const fresh = list(data.fresh).map((p) => row(p, { when: p.published ? day(p.published.slice(0, 10), today) : t('today.new') }));
    const starred = list(data.starred).map((p) => row(p, { when: t('today.later') }));
    const freshCount = Number(data.fresh_count) || 0;
    const shown = fresh.length + starred.length;
    return {
      rows: [...next, ...fresh, ...starred],
      more: Math.max(0, freshCount + (Number(data.starred_count) || 0) - shown),
      count: freshCount ? t('today.newPosts', { n: freshCount }) : '',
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
