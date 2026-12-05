# To-do

Self-hosted tasks that are as quick to write down as a note, and work offline. One field, type, Enter, done.

- **Quick add.** The field is at the top of every page on a computer and stays ready for the next task; on the phone a **+** at the bottom right opens it as a sheet on the keyboard, which stays open for the next one until you tap outside it. A task gets no date unless you give it one. Dates, times, deadlines, priority, list and repeats can go right into the text, in German or English, and show up as chips before you press Enter (tap a chip to keep those words as text):
  - `Milch kaufen morgen` → reminder tomorrow
  - `Zahnarzt Fr 14:30 !!` → reminder Friday 14:30, medium priority (`!` low, `!!` medium, `!!!` high)
  - `Steuer bis 31.7.`, `Folien morgen bis Freitag`, `report by friday` → a deadline (`bis`, `bis zum`, `spätestens`, `Frist`, `by`, `due`, `deadline` before a date)
  - `Müll rausbringen jeden Montag #haushalt` → weekly on Mondays, in the list Haushalt
  - `Geschenke 24.12.`, `in 2 Wochen`, `nächste Woche`, `übermorgen`, `um 9`, `3pm`, `täglich`, `werktags`, `alle 3 Tage`, …

  Or set them with the buttons under the field. New tasks take the page's list (or the day picked in Upcoming's month).
- **Two dates, both optional.** The **reminder** (bell) is when you want to do it: from that day on the task is on Today, and it pings at its time, or comes in the morning overview without one. The **deadline** (flag) is when it really has to be done: only a deadline makes a task overdue (red on Today, and in Start's count).
- **Waiting** (hourglass): can't go on until someone answers? *Warten* on the task's page, 3 days, a week, 2 weeks or a day you pick. Until then the task is out of Today, Upcoming and its list (folded away there) and under **Wartet** (in the sidebar, on the Lists page, and linked at the bottom of Today). On its day it's back on Today, marked *Wieder da*, until you tick it off or say *Fertig mit Warten*. A waiting task's reminder stays quiet.
- **Subtasks**, folding open right in the list, ticked off there or on the task's page (Enter makes the next one, like a checklist), moved up and down with the arrows there.
- **Priorities**: none, low, medium, high, shown as the colour of the tick circle; the most important come first.
- **Repeats**: daily, weekdays, weekly, every 2 weeks, monthly, yearly, or your own (every n days/weeks/months/years, chosen weekdays), counted from the due date or from the day you did it. Ticking one off moves it to its next date and keeps a done copy. "Monthly on the 31st" stays on the 31st after a short month.
- **Today**: past their deadline on top, then what's for today (reminders and deadlines up to today, tasks back from waiting), then **Irgendwann** with everything that has no date (folds away), and what you did today. **Upcoming** day by day or as a month, each task on the first day it's about (reminder or deadline), **Lists** with colours and the inbox, in your own order (the sort button on Lists, or the arrows on a list's page). **Search** across everything from every page (the magnifier, or `/`), in titles, notes, subtasks and names, accents and umlauts either way ("muller" finds "Müller"). Ticking off and deleting can be undone.
- **Papierkorb** (settings): what you deleted, for `TRASH_DAYS` after the undo is gone; bring a task back (into the inbox if its list is gone too) or empty it for good.
- **Areas** like "Zuhause" and "Arbeit" group lists (in the settings). Each device picks the area it shows, or all of them: Today, Upcoming and Lists then show only its tasks, and a new task goes to the area's first list. The inbox is in no area.
- **Reminders** as push notifications at a reminder's time, and a morning overview of what's on Today, with how many are past their deadline (or not, in the settings).
- **Calendar feed**: a secret address your phone's calendar subscribes to (*Abonnieren* opens it as `webcal://`), so open tasks with a reminder or a deadline show up next to Contacts' plans (on the reminder's day, else the deadline). All areas or one (a work phone gets only "Arbeit"), a new address when it leaked, or switched off.
- **Export**: all lists, tasks and areas (not the trash) as a JSON file, in the settings (`GET /api/export.json`).
- **Restore**: *Sicherung zurückholen* in the settings puts such a file back (`POST /api/restore`). It **replaces**: the lists, tasks and areas in the file come back as they were (out of the trash too), and whatever is here but not in the file goes into the trash, where it stays for `TRASH_DAYS` like anything you delete. Every device gets the result with its next sync; a change a device made offline before that still counts, as the later one. A file of another app or a damaged one is turned away before anything changes.
- **People** from [Contacts](../contacts/) (was People, and Stammtisch before that): `@Anna` in the quick add (`@` offers your contacts) or *Person* on a task's page links a task to them; their name shows in the list and links to them in Contacts, whose page for them lists their tasks and starts new ones. Tap a person's chip away and only that one goes. Needs both linked (see Contacts' README, *To-do*); without it nothing of this shows.
- **Start**: the home page ([Start](../start/)) shows what's due on its *Heute*. It asks `GET /api/link/today` with its own token in `LINK_TOKEN`, server to server like Contacts, and gets the number of tasks past their deadline and of the rest of Today's, and the first 8 of them as Today lists them: title, reminder date and time, deadline, whether it's overdue, priority, list and a link to the task. No notes or subtasks. In Start's work mode it asks with `?area=Arbeit` (whichever area you set there) and gets only that area's tasks, the way To-do shows them with the area picked. Start also **writes**: a task from one line in its field (`POST /api/link/task`, read like the field here: "Folien morgen 9 Uhr #Büro", and "@Anna" links her from Contacts; without a list it goes to the area's first one), a gift for a friend's birthday (`due_date` and `people` with the same call: "Geschenk für Anna", made once), a tick (`/api/link/done`, a repeating task moves on as it does here) and the undo after it (`/api/link/undo`). Your devices get these with their next sync. Since the server reads the line, the image includes `web/src/lib` as well.
- **Start's search**: Start's search field asks `GET /api/link/search?q=…` (2 to 100 characters; in its work mode with `&area=`, only that area's tasks) the same way and gets at most 6 tasks whose title or note has the words, case, accents and umlauts aside: title, list and date ("erledigt" for a done one) and a link to the task; open ones come first, and `more` counts the rest. The note itself stays here.
- **Calendar**: the calendar ([Calendar](../calendar/)) asks `GET /api/link/calendar?from=…&to=…` the same way and gets the open tasks due in those days (title, date, time, list, a link); with `&area=` only that area's, for its work mode. The calendar icon on a task's page opens a new appointment there with the task's day, time and text; Calendar's *Aufgabe in To-do* comes back as a task due on the meeting's day (`/new?due=…`).
- **Als Notiz**: with [Notizbuch](../notizbuch/) on the same server (`HOMESTACK_APPS`, see [kit](../../kit/README.md#the-other-apps)), a task becomes a note (date, subtasks as a checklist, the list as a label), and a note from Notizbuch comes the other way as a task with a link back. Web addresses in a task's note show as links under it.
- **Offline first**, like Notizbuch: all tasks are on the device, changes wait and sync when it's online. On a computer a sidebar with the area switch, the three pages and your lists, and a task opens beside the list. German and English.

## How the sync works

Each device writes to its own copy first (IndexedDB) and puts the change into an outbox. `POST /api/sync` sends the outbox and gets back everything changed since the device last asked (a number from one counter on the server). Ids are made on the device, so tasks written offline already exist. Changes are per field, and the latest change to a field wins. Ticking off a repeating task is done on the device (the next date comes from `web/src/lib/repeat.js`), so it works offline too. Details in `server/tasks.js` and `web/src/store/tasks.js`.

## Deploy

```sh
cp .env.example .env        # set ADMIN_PASSWORD and maybe PORT, TZ
docker compose up -d --build
```

The app listens on `127.0.0.1:$PORT`. Put nginx in front of it with HTTPS (see `deploy/`); offline use, reminders and installing it as an app all need HTTPS. The first start creates the account `ADMIN_USER`. Reminders need no setup: the push keys are made on the first start and kept in the database.

**Update:** `docker compose up -d --build`. Everything lives in the `todo-data` volume (`todo.db`). **Backup:** `sqlite3 todo.db ".backup …"`. After putting a backup back, each device notices on its next sync: it fetches everything again and sends back the tasks and lists the backup is missing ([kit](../../kit/README.md#offline-notizbuch-to-do)).

**Behind Authelia:** set `AUTH_PROXY_SECRET` (see [deploy/](../../deploy/README.md#one-login-for-all-apps)), and let `/ics/` through without a login (calendar apps can't log in; the address itself is the secret), like Contacts' rule in [authelia.yml](../../deploy/authelia.yml).

## Configuration

| Variable | Default | |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / – | Your account, created when there is none |
| `AUTH_PROXY_SECRET` | – | Log in through Authelia instead of To-do's own account (or `HOMESTACK_AUTH_PROXY_SECRET` in `homestack.env`) |
| `AUTH_PROXY_USERS` | – | Behind Authelia: who may come in (e.g. `felix`; or `HOMESTACK_AUTH_PROXY_USERS` in `homestack.env`) |
| `TZ` | `Europe/Berlin` | Due dates, times and reminders are in this time zone |
| `LINK_TOKEN` | – | The tokens the other apps ask for tasks with, separated by spaces: Contacts' `TODO_LINK_TOKEN`, Start's |
| `CONTACTS_URL` / `CONTACTS_LINK_TOKEN` | – | Contacts on the Docker network and a token in its `LINK_TOKEN`, for `@Anna` (the old `STAMMTISCH_URL` / `STAMMTISCH_LINK_TOKEN` still work) |
| `TRASH_DAYS` | 7 | Days a deleted task can come back on other devices before it's gone for good (0: never) |
| `VAPID_SUBJECT` | To-do's own address | A contact for the push services, `mailto:` or `https:`. Without it, To-do's https address as your devices reach it; Apple's push service (iPhone, Mac) refuses made-up ones like `mailto:…@localhost` |
| `PORT` | 3073 | |
| `DATA_DIR` | `/data` | Where `todo.db` lives |

To-do keeps one library for one person. Behind a shared Authelia, set `AUTH_PROXY_USERS` (or `HOMESTACK_AUTH_PROXY_USERS`) to your login.

## Developing

Needs Node 24 or newer (it uses the built-in `node:sqlite`).

```sh
npm install
cp .env.example .env    # set ADMIN_PASSWORD and DATA_DIR=./data
npm run dev            # API on :3073, reads .env
npm run dev:web        # Vue with hot reload on :5173
npm test               # sync, reminders, the calendar feed, the link API, repeats, quick add
```

`npm run build` builds the frontend into `dist/` (with `dist/sw.js`), which the server serves when it exists. The service worker (offline and reminders) only runs in the build.

Code map: `server/tasks.js` holds the SQL and the sync, `server/reminders.js` the push reminders, `server/ics.js` the calendar feed, `server/server.js` the routes, `server/link.js` what Contacts and Start ask for and what Start writes. In `web/src`, `store/tasks.js` is the device's copy and the sync, `lib/quick.js` reads dates and the rest out of a quick-add line, `lib/repeat.js` works out the next date of a repeating task, `lib/when.js` which page a task is on from its reminder, deadline and waiting (the server's Start card and morning overview use it too), `components/QuickAdd.vue` and `components/TaskRow.vue` are the field and the rows. `npm run icons` regenerates the app icons.
