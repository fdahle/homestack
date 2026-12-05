// Copied from kit/web/i18n.js by kit/sync.mjs. Change it there, not here.
import { ref } from 'vue';

// UI language (set in the settings). t('a.b', { n: 3 }) fills {n}.
// The kit brings the texts its own components use; the app adds its own with addMessages().
export const lang = ref('de');

const DICTS = {
  de: {
    back: 'Zurück',
    close: 'Schließen',
    save: 'Speichern',
    saved: 'Gespeichert',
    cancel: 'Abbrechen',
    delete: 'Löschen',
    more: 'Mehr',
    less: 'Weniger',
    nav: { label: 'Navigation', settings: 'Einstellungen' },
    areas: {
      label: 'Bereich',
      all: 'Alle',
      title: 'Bereiche',
      name: 'Name des Bereichs',
      newName: 'Neuer Bereich, z. B. Arbeit',
      add: 'Anlegen',
      delete: 'Bereich „{name}“ löschen',
      deleteConfirm: 'Den Bereich „{name}“ löschen? Was darin ist, bleibt erhalten.',
      noChoices: 'Noch nichts, was hineinpassen würde.',
    },
    login: { username: 'Benutzername', password: 'Passwort', submit: 'Anmelden', wrong: 'Benutzername oder Passwort falsch' },
    date: { day: 'Tag', month: 'Monat', year: 'Jahr', yearOptional: 'Jahr (optional)' },
    rating: { label: 'Bewertung', value: '{n} von 5 Sternen', none: 'Nicht bewertet' },
    account: {
      title: 'Konto',
      general: 'Allgemein',
      connections: 'Verbindungen',
      device: 'Dieses Gerät',
      syncOffline: 'Offline',
      syncError: 'Fehler',
      syncing: 'Gleicht ab …',
      syncWaiting: '{n} warten',
      syncNever: 'Noch nie',
      profile: 'Profil',
      name: 'Name',
      language: 'Sprache',
      theme: 'Darstellung',
      themes: { auto: 'Automatisch', light: 'Hell', dark: 'Dunkel' },
      fade: 'Blass zeigen',
      fadeDevice: 'Gilt auf diesem Gerät.',
      password: 'Passwort',
      currentPassword: 'Aktuelles Passwort',
      newPassword: 'Neues Passwort (mind. 8 Zeichen)',
      changePassword: 'Passwort ändern',
      passwordChanged: 'Passwort geändert. Andere Geräte sind abgemeldet.',
      viaProxy: 'Du bist über die Anmeldung des Servers angemeldet.',
      logout: 'Abmelden',
      logoutPending: '{n} Änderungen sind noch nicht auf dem Server und gehen beim Abmelden verloren. Trotzdem abmelden?',
    },
    backup: {
      restore: 'Sicherung zurückholen',
      restoreHint: 'Eine Export-Datei wieder einspielen.',
      confirm: 'Die Sicherung vom {date} zurückholen?\n\n{what}',
      replaces: 'Was jetzt hier ist, wird durch die Sicherung ersetzt.',
      restoring: 'Wird zurückgeholt …',
      restored: 'Sicherung zurückgeholt.',
      not_a_backup: 'Das ist keine Sicherung dieser App.',
      bad_backup: 'Die Sicherung ist beschädigt und wurde nicht eingespielt.',
    },
    apps: { open: 'Andere Apps' },
    shortcuts: { search: 'Suchen', close: 'Schließen' },
    sync: { rejected: 'Der Server hat eine Änderung nicht angenommen, sie wurde zurückgenommen.' },
    errors: {
      generic: 'Das hat nicht geklappt. Bitte noch einmal versuchen.',
      not_found: 'Nicht gefunden.',
      wrong_password: 'Das aktuelle Passwort stimmt nicht.',
      password_too_short: 'Das Passwort braucht mindestens 8 Zeichen.',
      password_too_long: 'Das Passwort darf höchstens 1024 Zeichen lang sein.',
      too_many_attempts: 'Zu viele Versuche. Bitte später noch einmal.',
      bad_date: 'Das Datum stimmt nicht.',
      bad_image: 'Das Bild ließ sich nicht lesen.',
      too_large: 'Das ist zu groß.',
      login_via_proxy: 'Die Anmeldung läuft über die Anmeldeseite des Servers. Lade die Seite neu.',
    },
  },
  en: {
    back: 'Back',
    close: 'Close',
    save: 'Save',
    saved: 'Saved',
    cancel: 'Cancel',
    delete: 'Delete',
    more: 'More',
    less: 'Less',
    nav: { label: 'Navigation', settings: 'Settings' },
    areas: {
      label: 'Area',
      all: 'All',
      title: 'Areas',
      name: 'Name of the area',
      newName: 'New area, e.g. Work',
      add: 'Add',
      delete: 'Delete the area “{name}”',
      deleteConfirm: 'Delete the area “{name}”? What is in it stays.',
      noChoices: 'Nothing yet that could go in.',
    },
    login: { username: 'Username', password: 'Password', submit: 'Log in', wrong: 'Wrong username or password' },
    date: { day: 'Day', month: 'Month', year: 'Year', yearOptional: 'Year (optional)' },
    rating: { label: 'Rating', value: '{n} out of 5 stars', none: 'Not rated' },
    account: {
      title: 'Account',
      general: 'General',
      connections: 'Connections',
      device: 'This device',
      syncOffline: 'Offline',
      syncError: 'Failed',
      syncing: 'Syncing …',
      syncWaiting: '{n} waiting',
      syncNever: 'Never',
      profile: 'Profile',
      name: 'Name',
      language: 'Language',
      theme: 'Appearance',
      themes: { auto: 'Automatic', light: 'Light', dark: 'Dark' },
      fade: 'Show faded',
      fadeDevice: 'Applies on this device.',
      password: 'Password',
      currentPassword: 'Current password',
      newPassword: 'New password (at least 8 characters)',
      changePassword: 'Change password',
      passwordChanged: 'Password changed. Other devices are logged out.',
      viaProxy: "You're logged in through the server's login.",
      logout: 'Log out',
      logoutPending: "{n} changes aren't on the server yet and will be lost when you log out. Log out anyway?",
    },
    backup: {
      restore: 'Restore a backup',
      restoreHint: 'Put an export file back.',
      confirm: 'Restore the backup from {date}?\n\n{what}',
      replaces: 'What is here now will be replaced by the backup.',
      restoring: 'Restoring …',
      restored: 'Backup restored.',
      not_a_backup: "That isn't a backup of this app.",
      bad_backup: "The backup is damaged and wasn't restored.",
    },
    apps: { open: 'Other apps' },
    shortcuts: { search: 'Search', close: 'Close' },
    sync: { rejected: "The server didn't take a change, so it was undone." },
    errors: {
      generic: "That didn't work. Please try again.",
      not_found: 'Not found.',
      wrong_password: "The current password isn't right.",
      password_too_short: 'The password needs at least 8 characters.',
      password_too_long: 'The password can be at most 1024 characters long.',
      too_many_attempts: 'Too many attempts. Please try again later.',
      bad_date: "That date doesn't work.",
      bad_image: "The picture couldn't be read.",
      too_large: "That's too large.",
      login_via_proxy: "Logging in goes through the server's login page. Reload this page.",
    },
  },
};

const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(into, from) {
  for (const [k, v] of Object.entries(from)) {
    if (isObject(v) && isObject(into[k])) merge(into[k], v);
    else into[k] = v;
  }
}

// { de: {…}, en: {…} } — the app's texts; they win over the kit's
export function addMessages(dicts) {
  for (const [code, dict] of Object.entries(dicts)) merge((DICTS[code] ??= {}), dict);
}

const lookup = (dict, key) => key.split('.').reduce((node, part) => node?.[part], dict);

export function t(key, vars) {
  const value = lookup(DICTS[lang.value], key) ?? lookup(DICTS.de, key);
  if (typeof value !== 'string') return key;
  return vars ? value.replace(/\{(\w+)\}/g, (m, name) => (vars[name] ?? m)) : value;
}

export const hasText = (key) => typeof (lookup(DICTS[lang.value], key) ?? lookup(DICTS.de, key)) === 'string';
