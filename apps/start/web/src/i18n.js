import { addMessages, lang, t } from './kit/i18n.js';

// Start's texts; the kit brings the common ones (back, save, login, dates, account, …)
export { lang, t };

const de = {
  nav: { label: 'Navigation', home: 'Start', settings: 'Einstellungen' },
  hello: { morning: 'Guten Morgen', day: 'Hallo', evening: 'Guten Abend', night: 'Gute Nacht' },
  home: {
    noApps: 'Noch keine Apps eingetragen. Sie kommen aus HOMESTACK_APPS in homestack.env (siehe README).',
  },
  today: {
    title: 'Heute',
    loading: 'Lädt …',
    quiet: 'Heute steht nichts an.',
    notSetUp: 'Noch keine App für „Heute“ eingerichtet (die Tokens in Starts .env, siehe README).',
    unreachable: 'Nicht erreichbar: {apps}',
    more: '{n} weitere',
    overdue: '{n} überfällig',
    dueToday: '{n} heute',
    noTime: 'heute',
    noUser: 'Kein Konto mit deinem Namen',
    birthday: 'Geburtstag',
    turns: 'wird {age}',
    episode: 'S{s} E{e}',
    new: 'neu',
    chapter: 'Kapitel {c} von {n}',
    percent: '{p} %',
    lastPlayed: 'zuletzt {when}',
  },
  settings: {
    today: 'Heute',
    todayHint: 'Was „Heute“ zeigt, holt Start beim Öffnen von den anderen Apps: fällige Aufgaben, Treffen und Geburtstage, neue Folgen, was du liest und spielst. Welche Apps gefragt werden, steht in Starts .env.',
  },
};

const en = {
  nav: { label: 'Navigation', home: 'Start', settings: 'Settings' },
  hello: { morning: 'Good morning', day: 'Hello', evening: 'Good evening', night: 'Good night' },
  home: {
    noApps: 'No apps listed yet. They come from HOMESTACK_APPS in homestack.env (see the README).',
  },
  today: {
    title: 'Today',
    loading: 'Loading …',
    quiet: 'Nothing due today.',
    notSetUp: 'No app set up for "Today" yet (the tokens in Start\'s .env, see the README).',
    unreachable: 'Not reachable: {apps}',
    more: '{n} more',
    overdue: '{n} overdue',
    dueToday: '{n} today',
    noTime: 'today',
    noUser: 'No account with your name',
    birthday: 'Birthday',
    turns: 'turns {age}',
    episode: 'S{s} E{e}',
    new: 'new',
    chapter: 'Chapter {c} of {n}',
    percent: '{p} %',
    lastPlayed: 'last {when}',
  },
  settings: {
    today: 'Today',
    todayHint: 'Start fetches "Today" from the other apps when you open it: tasks due, meetups and birthdays, new episodes, what you are reading and playing. Which apps it asks is set in Start\'s .env.',
  },
};

addMessages({ de, en });
