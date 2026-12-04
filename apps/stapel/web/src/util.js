import { lang, t } from './i18n.js';
import { errorText as kitErrorText, rememberedRef } from './kit/util.js';

// The kit's helpers (toasts, dates, shortcuts, …); errorText below is Stapel's own
export * from './kit/util.js';

// Which issues a series shows faded (settings, this device): the ones you don't own, the ones
// you haven't read, or none
export const FADES = ['owned', 'read', 'off'];
export const fade = rememberedRef('stapel.fade', 'owned', { allowed: FADES });

// Only covers stored on the server are shown. GCD's scans can't be used: GCD doesn't
// allow servers to download them, and its image server sends
// Cross-Origin-Resource-Policy, so browsers refuse to show them on other sites.
export const coverSrc = (issue) => (issue?.cover_file ? `/covers/${issue.cover_file}` : null);

// Whether an issue's cover is on its way from Comic Vine
export const coverWaiting = (issue) => Boolean(issue?.cv_cover_url && !issue.cover_file);

// Whether an issue's details are still on the waiting list for GCD
export const detailsWaiting = (issue) => Boolean(issue?.gcd_id && !issue.details_at && !issue.details_failed);

// A time from now as "in 25 Min.", "um 21:40" or "Mo., 08:00"
export function fmtWhen(iso) {
  if (!iso) return '';
  const at = new Date(iso);
  const minutes = Math.round((at - Date.now()) / 60_000);
  if (minutes <= 1) return t('time.now');
  if (minutes < 60) return t('time.inMinutes', { n: minutes });
  if (minutes < 24 * 60 && at.getDate() === new Date().getDate()) {
    return t('time.at', { time: at.toLocaleTimeString(lang.value, { hour: '2-digit', minute: '2-digit' }) });
  }
  const days = Math.round(minutes / (24 * 60));
  if (days >= 2) return t('time.inDays', { n: days });
  return at.toLocaleString(lang.value, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

// "1, 2, 3, 5, 7, 8, 9" → "1–3, 5, 7–9" (non-numeric numbers are listed as they are)
export function compressNumbers(numbers) {
  const parts = [];
  let start = null;
  let prev = null;
  const flush = () => {
    if (start === null) return;
    parts.push(start === prev ? String(start) : prev === start + 1 ? `${start}, ${prev}` : `${start}–${prev}`);
    start = prev = null;
  };
  for (const n of numbers) {
    const v = /^\d+$/.test(n) ? Number(n) : null;
    if (v !== null && prev !== null && v === prev + 1) {
      prev = v;
      continue;
    }
    flush();
    if (v === null) parts.push(n || '–');
    else start = prev = v;
  }
  flush();
  return parts.join(', ');
}

// "1-5, 8, 10a" → Set of number strings
export function parseNumberList(text) {
  const out = new Set();
  for (const part of String(text).split(/[,;\s]+/).filter(Boolean)) {
    const range = /^(\d+)\s*[-–]\s*(\d+)$/.exec(part);
    if (range) {
      const [a, b] = [Number(range[1]), Number(range[2])].sort((x, y) => x - y);
      for (let n = a; n <= b && out.size < 10000; n++) out.add(String(n));
    } else out.add(part);
  }
  return out;
}

export const issueLabel = (issue) => (issue.number ? `#${issue.number}` : t('oneShot'));

// "1974-04-00" → "April 1974"; GCD also has free text like "April-May 1974", shown as it is
export function formatKeyDate(keyDate) {
  if (!keyDate) return '';
  const m = /^(\d{4})(?:-(\d{2}))?/.exec(keyDate);
  if (!m) return keyDate;
  const month = Number(m[2]);
  if (!month || month > 12) return m[1];
  return new Intl.DateTimeFormat(lang.value, { month: 'long', year: 'numeric' }).format(new Date(Number(m[1]), month - 1, 1));
}

export const yearRange = (s) => (s.year_began ? `${s.year_began}${s.year_ended && s.year_ended !== s.year_began ? `–${s.year_ended}` : ''}` : '');

// Lower case, without accents and umlauts (Müller → muller, ß → ss), for matching
export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/ß/g, 'ss');

const LANGUAGE_NAMES = { de: 'DE', en: 'EN', fr: 'FR', nl: 'NL', it: 'IT', es: 'ES', sv: 'SV', da: 'DA', no: 'NO', fi: 'FI', pl: 'PL', pt: 'PT' };
export const languageTag = (code) => (code ? LANGUAGE_NAMES[code] || code.toUpperCase() : '');

// --- errors (toasts and the rest come from the kit) ---

// GCD's limit says when it's available again; everything else as the kit words it
export function errorText(err) {
  if (err?.code === 'gcd_busy') {
    const at = err.data?.retryAt ? new Date(err.data.retryAt) : null;
    return at ? t('errors.gcdBusyUntil', { time: at.toLocaleTimeString(lang.value, { hour: '2-digit', minute: '2-digit' }) }) : t('errors.gcdBusy');
  }
  return kitErrorText(err);
}
