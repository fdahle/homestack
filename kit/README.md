# Design kit

The look and the shared code of the homestack apps that use Vue + Express: one design language (colours, type, cards, covers, navigation), the same login, the same icon style. Each app keeps building from its own folder: `sync.mjs` **copies** the kit into the apps, and the copies are committed.

```sh
node kit/sync.mjs           # after changing anything in kit/
node kit/sync.mjs --check   # does every app match the kit?
```

| Kit | Copied to | What it is |
|---|---|---|
| `web/` | `apps/<app>/web/src/kit/` | `tokens.css` (colours, sizes, light and dark), `base.css` (layout and components), `theme.js` (light, dark or automatic), `i18n.js`, `api.js`, `util.js`, `icons.js`, `links.js` (the other apps), `components/` |
| `server/` | `apps/<app>/server/kit/` | `users.js` (accounts table), `auth.js` (login: own accounts or a login proxy), `http.js` (Express setup, `/healthz`, account routes, frontend, errors), `links.js` (`HOMESTACK_APPS`), `errors.js`, `backup.js` (putting a backup back), tests |
| `scripts/` | `apps/<app>/scripts/kit/` | `icons.js`: draws the app icon (white symbol on a rounded square in the app's colour) |

Apps using it: Backlog, Checkpoint, Watchlist, Regal, Stammtisch, Stapel, Notizbuch, To-do, Start, Puls; Fernweh for its colours, icon, login and accounts (`server/accounts.js`, with `verifyLegacy` for its passwords from before), the app switcher and the settings list, and Stammbaum for its colours, icon, light/dark switch, the look of its tabs and sidebar, and the settings list (the list is at the top of `sync.mjs`). `node kit/sync.mjs stammtisch` syncs only the apps named. Don't edit files in an app's `kit/` folder: the next sync overwrites them. Change the kit here, sync, commit both.

## Phone and computer

Phone first. From **1024px** wide:

- the bottom tabs become a **bar across the top** (app icon and name, room for a switch like Watchlist's films/series next to it, the tabs, settings at the right end). `<AppShell nav="side">` makes it a sidebar instead (Notizbuch and To-do, with their labels and lists in it). A page whose top bar would only repeat the app's name (Regal's and Watchlist's libraries) shows it on the phone only (`class="phone-only"` on its `TopBar`);
- `<main class="wide">` uses up to 1180px (lists, grids, stats); plain `<main>` stays a 760px column (forms, settings);
- cover grids get bigger tiles, stat cards sit side by side (`.stat-cards`);
- a list with its entries as child routes (**SplitView**) shows the open entry **beside** the list. On the phone the entry replaces the list. `Esc` closes it, `/` focuses the search where a page sets that up (`useShortcut`).

`.phone-only` and `.desktop-only` hide things on the other one.

A list's less used filters (Regal's author, series and e-book, Watchlist's genre and country) sit **behind a filter button**: an icon button in the top bar on the phone (`.filter-btn`, with a `.filter-dot` while one is set), a `.btn.filter-toggle` beside the sort on a computer, and the selects in `.filters` under the toolbar. The panel opens by itself when a link sets one of them.

A search field (`type="search"`) that has the focus when the app goes to the background loses it, so the phone's keyboard doesn't pop up the next time the app is opened (`AppShell`).

## How an app uses it

**Styles** (`main.js`): `kit/tokens.css`, then `kit/base.css`, then the app's own `style.css`. The app's `style.css` sets its colours in `:root`, at least `--accent`, `--accent-text`, `--accent-soft`, each as a `light-dark(light, dark)` pair (no `prefers-color-scheme` blocks: those would ignore the setting below). It may tint `--bg`, `--surface`, `--line`, `--text`, `--muted`, and sets `--cover-ratio` when its covers aren't 2:3. Status colours go into `--st`/`--st-soft` via classes such as `.st-playing`. A `.status-picker` shows `--n` buttons per row (4 unless set): Checkpoint sets 6 and 3 on the phone, Watchlist's five series statuses 5 and 3.

An app with two modes (Watchlist: films and series) gives the second mode its own shade of the accent: it sets `data-mode` on `<html>` and overrides `--accent`, `--accent-soft` and `--bar` under `:root[data-mode="series"]`, as light-dark pairs too.

**Light and dark**: the system decides, unless *Darstellung* in the settings (in `GeneralSettings`) pins one for this device. `theme.js` sets `data-theme` on `<html>`, which pins `color-scheme` and so every `light-dark()` pair, and gives the phone's status bar (`<meta name="theme-color">`) the chosen theme's colour. The app's `index.html` has a light and a dark `theme-color` meta (with `media`) and, before the title, `<script src="/theme-init.js"></script>`: `web/public/theme-init.js` holds the one line from the top of `theme.js` that sets `data-theme` before the first paint (a file, not inline: the page's Content-Security-Policy, below, runs scripts from the app itself only). An app that works offline lists `/theme-init.js` among the files its service worker keeps. The app's `manifest.webmanifest` has **no** `theme_color`: an app installed from Chrome on Android paints the system navigation bar (back, home) in that one fixed colour, light even in dark mode. Without it the bar follows the phone's own light or dark.

**Texts**: the app's `i18n.js` calls `addMessages({ de, en })` from `kit/i18n.js` and re-exports `lang` and `t`. The kit brings back/close/save/cancel/delete, login, dates, rating, account settings and the common errors; the app's texts win where both have a key.

**Icons**: `addIcons({ name: '<path …/>' })` in the app's `icons.js` for symbols the kit doesn't have (24×24, 2px round stroke). Import it in `main.js`.

**Router**: `installAuthGuard(router)` from `kit/api.js` (the login route must be named `login`, pages without login get `meta: { public: true }`), `scrollBehavior` from `kit/util.js`. A list with entries beside it is a top-level route with children:

```js
{ path: '/', name: 'library', component: LibraryView, children: [{ path: 'game/:id', name: 'game', component: GameView, props: true }] }
```

and `LibraryView` wraps its content in `<SplitView>`.

**Components**: `AppShell` (the whole frame: pages, navigation, toast; `App.vue` is just `<AppShell name="…" :tabs :extras>`), `TopBar`, `SplitView`, `Cover`, `StarRating` (1–10 as half stars), `PartialDate` (a year, a month or a day), `BarList`, `Icon`, `LoginPage`, `AppSwitcher` (see [The other apps](#the-other-apps)), `HeaderCorner` (the gear and the apps at the top right, below). Covers a list shows faded (`.faded` on a tile: grey and see-through, coloured again when pointed at), so what's still missing stands out: *Blass zeigen* in the app's settings, a row with segmented buttons; the app keeps the choice per device in a `rememberedRef` (Regal, Checkpoint, Watchlist: what you haven't read, played to the end or watched, in the library under "All"; Stapel: the issues of a series you don't own or haven't read).

**Settings** (every app on the kit; Fernweh over its map, Stammbaum without the router): a list, not a page of cards. `SettingsGroup` is a heading over rows in one card, `SettingsRow` one line: icon, label, a short hint, and at the end either a control that applies at once (in its slot; `stack` puts it under the label on the phone) or, with `to`, the current value (a coloured dot with `state`: `ok`, `warn`, `error`, `off`) and an arrow to a page of its own, or with `href` a link (another site in a new tab; `#/…` a page of the app, for Stammbaum, which has no router) or a download. The settings view is a `SplitView`, its pages are child routes, so on a computer a page opens beside the list. The groups, in this order: the app's own (named after the app), *Verbindungen* (what the server is connected to: Calibre, Gemini, the catalogues; mostly status, set in `.env`), and `GeneralSettings` last (*Allgemein*: light or dark, the app's rows in its slot in this order: `DeviceRow` for an app that works offline (how this device's copy stands, opening the app's page with the details), import, export, `RestoreRow` (below); then the account; `:account="false"` leaves it out, as in Stammbaum, where the server's login decides). Fernweh and Stammbaum draw their main page their own way, so the kit's `base.css` would restyle it: they get the kit's look only inside `.kit-page`, from `import 'virtual:kit-page.css'` (the Vite plugin in `scripts/kit-page.js`). The account row opens `AccountPage` (name, language, password, logout), routed as the settings' child `account`:

```js
{ path: '/settings', name: 'settings', component: SettingsView, children: [
  { path: 'calibre', name: 'settings-calibre', component: CalibreSettings },
  { path: 'account', name: 'settings-account', component: () => import('./kit/components/AccountPage.vue') },
] }
```

**Server**:

```js
import { createUserStore } from './kit/users.js';
import { createAuth } from './kit/auth.js';
import { createApp, errorHandler, mountAccount, route, serveFrontend, servePrivateFiles } from './kit/http.js';

const users = createUserStore(db);                 // users + settings tables
const auth = createAuth({ users, cookie: 'checkpoint_session' });
const app = createApp();                           // trust proxy, JSON, GET /healthz
mountAccount(app, { auth, users, protect: ['/api', '/covers'] });
// … the app's routes, all behind the login …
servePrivateFiles(app, '/covers', COVER_DIR);
serveFrontend(app, distDir);
app.use(errorHandler((err, req, res) => false));   // answer app-specific errors, return true
await auth.ensureAdmin();
```

Throw `new BadRequest('code')` (from `kit/errors.js`) for a 400 the frontend shows as `t('errors.code')`.

## The other apps

Not everyone runs every app, so an app only links to the others it's told about: `HOMESTACK_APPS`, the names and public addresses of the apps you run, written once in `homestack.env` at the top of the repository (see [homestack.env.example](../homestack.env.example); every app's `docker-compose.yml` and `npm start` read it, an app's own `.env` can override it). `server/links.js` reads it and `GET /api/me` passes it on as `apps`. Without it, nothing below shows and each app looks as it does on its own. `node try.mjs` sets it for the apps it starts together.

- **The top right of every app** (`HeaderCorner`): the gear for the settings, then the apps icon (`AppSwitcher`) as the last thing in the header, its apps opening below it. AppShell puts it at the end of the bar across the top on a computer (the `extras` entry named `settings` becomes the gear) and TopBar at the end of every page the navigation leads to on the phone — and on a computer too in apps with a sidebar (`nav="side"`: Notizbuch, To-do). Apps with a header of their own put it there: Notizbuch's search header, Fernweh's map (its settings are the route `/settings` over the map), Stammbaum (`href="#/settings"`; its server sends the app list at `api/apps`). So pages don't add a gear of their own, and the settings don't list the apps. Each app opens in a new tab. It brings its own styles (`web/apps.css`), so it also works where `base.css` isn't loaded.
- **Handing something over** (`web/links.js`): `hasApp('todo')` decides whether a button shows; `handOff('todo', '/new', data)` opens that page of the other app with `data` after the `#` (`#hs=<base64url JSON>`), so no server, proxy or log sees it, and it needs no token: the other app makes the item for whoever is logged in there. The receiving page reads it with `readHandoff(route.hash)`. The data: `{ title, text, items: [{ text, done }], labels, from: { app, url } }`; each app takes what it can use and checks the rest like anything typed.

| From | To | What happens |
|---|---|---|
| Notizbuch, *Als Aufgabe* | To-do `/new` | The note becomes a task: the checklist its subtasks, a label names the list (if one is called that), a link back to the note at the end of the task's note. The note goes to the archive (with undo); its files stay there |
| To-do, *Als Notiz* | Notizbuch `/new` | The task becomes a note: the date as a line, the subtasks as a checklist, the list as a label. The task is deleted (with undo) |

A task's note shows its web addresses as links underneath; one of another homestack app is called *In Notizbuch öffnen*.

**Reading another app's data** goes server to server instead, container to container with a token (`server/links.js`; setup in [deploy/](../deploy/README.md#apps-that-talk-to-each-other)): the asked app answers `mountLink(app, '/api/link/…', handler, { id: 'stammtisch' })` before the login, for any token in its `LINK_TOKEN`, else the one derived from `HOMESTACK_LINK_SECRET` for its `id`; the asking app reads `linkTarget('STAMMTISCH', 'Stammtisch')` (`STAMMTISCH_URL`, `STAMMTISCH_LINK_TOKEN`, else `http://stammtisch:3000` and the derived token when the secret is set and Stammtisch is in `HOMESTACK_APPS`) and calls `askLink(target, path)`, which throws an error that says what's wrong. **Writing** works the same way: the asked app answers `mountLinkAction(app, '/api/link/…', handler)` (POST, a small JSON body in `req.body`, its own checks), and the asking app sends `askLink(target, path, { body })`; when the app says no, the error carries its `status` and `code` (Start's Puls card logs meals this way). Without the settings, the route answers 404 and the asking side shows nothing.

| Link | What it's for |
|---|---|
| To-do → Stammtisch `/api/link/people` | Your friends' names for `@Anna` in To-do (kept on the device for offline) |
| Stammtisch → To-do `/api/link/tasks` | A friend's tasks on their page in Stammtisch (the To-do account with your name) |
| Fernweh → Stammtisch `/api/link/people` | Your friends' addresses on Fernweh's map |
| Start → To-do, Stammtisch, Watchlist, Regal, Checkpoint `/api/link/today` | Start's *Heute*: tasks due, plans and birthdays, new episodes, what you read and play (each app's README, under *Start*) |

A handoff can carry friends too (`people: [{ id, name }]`): Stammtisch's *In To-do* starts a task about them.

## Login

Every app is for one person (one library). By default it has its own single account so anyone can run it standalone: `ADMIN_USER`/`ADMIN_PASSWORD` create it, the session cookie lasts 400 days, logging out or changing the password ends the sessions on all devices, and wrong guesses are limited per address, per name and in total. Passwords are 8 to 1024 characters (longer ones get a 400 before scrypt sees them).

Behind **Authelia**, set `AUTH_PROXY_SECRET` (each app its own) in the app's `.env` and `AUTH_PROXY_USERS` there or once for all as `HOMESTACK_AUTH_PROXY_USERS` in `homestack.env` (a shared `HOMESTACK_AUTH_PROXY_SECRET` works too, but then one broken app could speak for you to the others), and let nginx pass the user on:

```nginx
location / {
    include /etc/nginx/snippets/authelia-authrequest.conf;
    proxy_set_header Remote-User $user;
    proxy_set_header Remote-Name $name;
    proxy_set_header X-Auth-Proxy-Secret "<the same secret>";
    proxy_pass http://127.0.0.1:<port>;
}
```

The app then trusts `Remote-User` only together with that secret, creates the local profile row the first time it sees a user, and hides the password and logout settings. Without the secret every request gets a 403, so nothing else that reaches the port can claim to be someone. `AUTH_PROXY_USERS` / `HOMESTACK_AUTH_PROXY_USERS` (names separated by commas) says who may come in; set it to your login so nobody else with an Authelia account can reach your library even if a rule there is too wide. Left empty, **nobody** gets in through the proxy (and the server says so in its log), so a missing `homestack.env` can't open an app to everyone; `*` lets in whoever Authelia lets through. Login attempts are counted per address, an IPv6 address by its /64.

`serveFrontend` sends the page with a Content-Security-Policy (`pagePolicy` in `http.js`): scripts, styles, calls and workers only from the app itself, pictures also from anywhere over https, no plugins, no framing by other sites. An app that needs more adds to it, e.g. `serveFrontend(app, dist, { csp: { 'script-src': "'wasm-unsafe-eval'" } })` for the barcode scanner's WebAssembly (Regal, Stapel). Every response says `X-Content-Type-Options: nosniff`.

Every server from `createApp()` refuses changes under `/api` (anything but GET/HEAD) that a browser says come from another site or another subdomain (`Sec-Fetch-Site`, else `Origin`), with a 403 `cross_site`. SameSite cookies alone don't keep sibling subdomains out. Requests that don't say where they come from (curl, another server) pass.

Logging out on a device runs the steps apps register with `onLogout()` (`web/api.js`): the offline apps send what's waiting, then delete the device's copy; To-do also ends the device's reminders.

## Offline (Notizbuch, To-do, Puls)

The device keeps everything and syncs through `POST /api/sync`: `web/offline.js` on the device, `server/sync.js` on the server (how each works is at the top of the file).

**A change the server doesn't take** (it fails the server's checks) leaves the outbox, and the device goes back to the server's version of that item (`current` in the answer), with a toast, so it doesn't quietly keep something no other device sees. An item the server never got is removed from the device.

**A new local store** (an app adds one to `kinds` or `extraStores`) is made the next time the device opens its copy: `web/localdb.js` opens the database as it is and, when a store is missing, once more one version up. Other open tabs of the app let go of the old version and load again.

**A backup put back, or a new database:** every database has its own name (made on its first start), and the counter of its changes only goes up. When a device's copy names another database, or has seen more of the counter than the server has (the server went back in time), the server asks it to start over. The device fetches everything, then sends back what the server lost (`web/startover.js`): items the server doesn't have, and the fields of items the device changed at least as late as the server did. Changes the server has made since win, and so do items deleted for good. Kinds a sync can't create (Notizbuch's files) are left out with `sendBack`. Only a device that missed so much that the server's counter has passed its copy again, before that device syncs, can't tell. It then gets what came after its copy, but not what the restore lost.

## Icons

`scripts/make-icons.js` in each app describes only its symbol and calls `writeIcons({ accent, glyph, svg, out })` from `scripts/kit/icons.js`. `npm run icons` writes the PNGs and `icon.svg` to `web/public/`.

| App | Symbol | Accent |
|---|---|---|
| Backlog | a bookmark with a tick | slate blue `#4b5d78` |
| Stammtisch | three friends | terracotta `#b2482a` |
| Checkpoint | checkered flag | indigo `#5448c8` |
| Stapel | pile of comics | blue `#2f5fa8` |
| Watchlist | film frame with a play button | teal `#14787a` |
| Regal | books on a shelf | forest green `#3d7a3a` |
| Fernweh | map pin | plum `#7b3fa0` |
| Notizbuch | a note slip with a folded corner | amber `#b07c00` |
| To-do | a tick swinging out of a box | raspberry `#b02058` |
| Stammbaum | the little tree from its top bar | walnut `#7a4e2d` |
| Start | a house with a door | graphite `#41464f` |
| Puls | a heartbeat line | pulse red `#c8322f` |

## Backups

Every app has `GET /api/export.json` (everything you have, as a file naming the app: `{ app: 'todo', exportedAt, … }`) and puts such a file back with `POST /api/restore` (Backlog and Fernweh have theirs from before the kit: `POST /api/import`, which merges, and `POST /api/backup/restore`). In the settings, `RestoreRow` sits after the export: it picks the file, turns away one of another app, asks first (the backup's date and, from the app's `what` function, what is in it and what happens to what is here now), sends it, and emits `restored` for the app to load its data again (an offline app syncs). The route reads its body itself, after the login check (`createApp({ bigBodies: ['/api/restore'] })`, `bigJson('50mb')`).

On the server, `backup.js` has the shared parts: `checkBackup(data, app)` (400 `not_a_backup`), `listOf` and `cleanRow` (rows checked against the table's columns: a whole number for `INTEGER`, text for `TEXT`, any JSON for the app's JSON columns), `replaceRows` (a table then holds exactly the backup's rows, by id; a row that is still the same thing is updated, so what the export leaves out, like a cover file, stays) and `restoring(db, fn)` (one transaction; a constraint the file breaks is a 400 `bad_backup` with a `detail` naming the row, and nothing changes). Offline apps restore through the sync engine instead: `createSync(…).restore(items)` writes every item with a new `seq` and puts what the backup doesn't have into the trash, so each device gets all of it with its next sync without starting over. What a restore keeps, replaces or leaves alone is each app's own and in its README.

