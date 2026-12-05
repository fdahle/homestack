# Start

The home page for the homestack apps: every app you run as a big icon, and under *Heute* what's waiting in them today. For one person: you.

- **Quick capture** at the top: type a line, Enter makes it a task in To-do (read like To-do's own field: "Folien morgen 9 Uhr !! #Büro"; "@Anna" links her from Contacts), *Notiz* a note in Notizbuch, *Termin* an appointment in Calendar (read by Calendar: "Zahnarzt Fr 14:30", "Team-Essen morgen 12-13 Uhr", "Urlaub 24.12."; without a time all day, without a day today; at work on the work side). Shows when any of them is set up.
- **Private and work.** A switch at the top picks the mode; each mode has its own layout. Work mode hides films, games, books, comics and blogs by default, and To-do and Notizbuch send only your work area (their own *areas*, "Arbeit" unless you set another). In the settings each device follows your work hours (e.g. Mon–Fri 8–17) or is always one mode, and the switch holds until the end of the day.
- **Customise** (the pencil next to the switch): the order of the app tiles and of the cards, and which show, for the mode you're in. Arrows and the eye work on the phone; on a computer you can drag the rows too. Saved on Start's server, so phone and laptop look the same.
- **All your apps in one place.** The ones listed in `HOMESTACK_APPS` (in `homestack.env`, like the app switcher in every app), each opening in a new tab. On a phone, put Start on the home screen and it's the one icon you need; each app opens as its own installed app, if you installed it.
- **Heute**, fetched fresh from the apps each time you open the page (and when you come back to it after a few minutes):
  - **Calendar:** your appointments still to come today and tomorrow's, from your calendars and your own, for the mode (work mode: only the work side). The row opens the meeting link if there is one, otherwise the appointment in Calendar.
  - **To-do:** what's overdue and due today, most important first, with how many there are in all. Tick a task off right there (with an undo).
  - **Notizbuch:** your pinned notes, with the start of the text and how much of the checklist is ticked.
  - **Contacts** (was People, and Stammtisch before that): plans for the next two weeks, and whose birthday is coming up (with the age they turn); at work only your colleagues, in private everyone else. The gift next to a birthday puts "Geschenk für Anna" into To-do, due three days before and about her (so it shows on her page in Contacts too); a second tap doesn't add it again. A plan whose day has passed comes first with "Hat es stattgefunden?": ✓ or ✕ answers it in Contacts.
  - **Stammbaum:** the family's birthdays (with the age they turn, and the gift as above) and wedding and other anniversaries of the next two weeks, from the family tree; each opens the person there. Someone in both Contacts and Stammbaum has their birthday here only (the same day, first name and age).
  - **Watchlist:** new episodes of the shows you follow from the last week, and what airs in the next one. Tick an aired one seen (with an undo).
  - **Regal:** the books you're reading and how far you are. Set the page you're on right there (the bookmark).
  - **Checkpoint:** the games you're playing, the last one played first.
  - **Stapel:** what to read next, the next comic you own per series you've started. Tick one read.
  - **Backlog:** where you left off (the next post of the blog you read last), new posts and read-later. Tick one read; the row opens the post itself.
  - **Fernweh:** trips that are on or start within 60 days, and places you planned for around now. They open on the map.
  - **Puls:** today's food against the target (kcal, protein, quality), your habits and this week's training. This card also **writes**: log a meal in one line or tap one of your usual ones, tick a habit, enter the weight when it's due (more than a week since the last). It goes straight into Puls.

  Each entry opens in its app. Covers load from the app itself, with your login there. An app that isn't set up stays out; one that doesn't answer within a few seconds is named at the bottom, and the rest show anyway.
- **A morning summary** as a push message, at the time and on the days you choose (settings, *Morgens*): your appointments with the first one's time, the tasks due, today's birthdays (contacts from Contacts and family from Stammbaum, someone in both once), anniversaries and plans. On work days (your work hours) with your work area, otherwise private; nothing on a day with nothing on. Switched on per device; VAPID keys are made on the first start (`VAPID_SUBJECT` sets the push services' contact, else Start's https address). On an iPhone Start has to be on the home screen.
- **Search across all apps**: the magnifier next to the mode switch, or `/` on a keyboard. Start asks every app at once (`GET /api/link/search?q=`, described in each app's README) and shows the hits by app, each opening in its app. It searches the mode you're in: the apps hidden in that mode's layout aren't asked (at work no films, games or books), To-do and Notizbuch only the mode's area, Calendar and Contacts only that side (`&mode=`; at work only colleagues).
- **Refresh and offline:** the arrow next to the mode switch asks the apps again. Start keeps the page itself and the last *Heute* of each mode on the device: without a network (or while the apps are slow) it opens with that and says how old it is, and asks again once it's back online. Past midnight an open page moves on to the new day by itself. Logging out takes the kept *Heute* away.
- **Backup:** *Einstellungen exportieren* in the settings saves your layouts, areas, work hours and the morning summary as JSON; *Sicherung einspielen* puts them back.
- A greeting and the date, light and dark, German and English, the kit's look on the phone and on a computer, installable.

Start stores only the account and your layouts, areas and work hours (`server/prefs.js`). Everything it shows stays in the other apps; which mode a device follows stays on that device.

## How Heute gets its data

Start's server asks each app container to container, over the shared Docker network, never through nginx or Authelia: `GET /api/link/today?user=<your name>` with a token (the [design kit's links](../../kit/README.md#the-other-apps)). Each app answers with a few entries, at most 8 per list, and only what Start shows. The answers are described in each app's README, under *Start*. The name tells To-do whose tasks to send (the account with that name, like everywhere behind Authelia). The other four keep one library and send it whatever the name, so **Start is for you alone**: behind Authelia set `AUTH_PROXY_USERS=felix`, and the rule in [deploy/authelia.yml](../../deploy/authelia.yml) lets only you in, with the second factor.

Per app, once (shown for To-do):

```sh
token=$(openssl rand -hex 32)
# To-do: add it to LINK_TOKEN in apps/todo/.env (several tokens there are separated by spaces)
# Start: TODO_LINK_TOKEN=$token in apps/start/.env
```

Both containers must join the network `homestack` in their `docker-compose.override.yml` ([deploy/](../../deploy/README.md#apps-that-talk-to-each-other)). Start then reaches the app at `http://todo:3000`; `TODO_URL` changes that. The same goes for Calendar, Notizbuch, Contacts, Stammbaum, Fernweh, Watchlist, Regal, Stapel, Checkpoint, Backlog and Puls, with their own prefix (`CALENDAR_`, `NOTIZBUCH_`, `CONTACTS_` (the old `STAMMTISCH_` still works), `STAMMBAUM_`, `FERNWEH_`, `WATCHLIST_`, `REGAL_`, `STAPEL_`, `CHECKPOINT_`, `BACKLOG_`, `PULS_`). With `HOMESTACK_LINK_SECRET` in `homestack.env` none of these tokens are needed: every app listed in `HOMESTACK_APPS` is asked at its container. Restart both apps after a change. When Start starts, it lists the apps it will ask, and the server log says why an app didn't answer.

**Writing:** the page sends `POST /api/today/<app>/<action>` to Start's server, which passes it on as `POST /api/link/<action>` with the same token. Only the actions in `ACTIONS` (`server/today.js`) get through: Puls `meal`, `habit`, `weight`; To-do `task`, `done`, `undo`; Notizbuch `note`; Calendar `event` (with `mode`); Backlog and Stapel `done`, `undo` (read, and unread again); Watchlist `done`, `undo` (an episode seen, and unseen again); Regal `page` (the page of a book you're reading); Contacts `settle` (whether a past plan happened). The app checks them like any change from a device and answers with its card again; when it says no ("bad_text"), the page shows why.

**Areas (work mode):** the page says which mode it's in (`GET /api/today?mode=work`, and `mode` in what it writes). Start's server turns that into the area from your settings and asks To-do and Notizbuch with `?area=<name>` (and passes `area` along with a new task or note, so it lands in that area's first list or label). Calendar and Contacts are asked with `?mode=private|work` instead (Calendar: the calendars of that side; Contacts: colleagues at work, everyone else in private). The other apps aren't asked for either. An area the app doesn't have is named on its card, and everything comes.

## Deploy

```sh
cp .env.example .env        # ADMIN_USER, or AUTH_PROXY_SECRET + AUTH_PROXY_USERS; the tokens
docker compose up -d --build
```

The app listens on `127.0.0.1:$PORT`. [deploy/home.fdahle.de.conf](deploy/home.fdahle.de.conf) is the nginx configuration behind the homestack Authelia login (the steps are in [deploy/](../../deploy/README.md#one-login-for-all-apps)). Add `start=https://home.fdahle.de` to `HOMESTACK_APPS` so the apps' switchers show Start as well.

**Update:** `docker compose up -d --build`. The volume `start-data` holds only `start.db` (the account, your layouts and work hours).

## Configuration

| Variable | Default | |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / – | Your account, created when there is none |
| `AUTH_PROXY_SECRET` | – | Log in through Authelia instead (see the [design kit](../../kit/README.md#login)) |
| `AUTH_PROXY_USERS` | – | Who may come in through Authelia: `felix` |
| `CALENDAR_LINK_TOKEN`, `TODO_LINK_TOKEN`, `NOTIZBUCH_LINK_TOKEN`, `CONTACTS_LINK_TOKEN`, `STAMMBAUM_LINK_TOKEN`, `FERNWEH_LINK_TOKEN`, `WATCHLIST_LINK_TOKEN`, `REGAL_LINK_TOKEN`, `STAPEL_LINK_TOKEN`, `CHECKPOINT_LINK_TOKEN`, `BACKLOG_LINK_TOKEN`, `PULS_LINK_TOKEN` | – | One token per app for *Heute*, also in that app's `LINK_TOKEN`. Unset: the app isn't asked |
| `TODO_URL`, … | `http://<app>:3000` | Where Start reaches the app, if not at its container name |
| `HOMESTACK_APPS` | – | The apps and their public addresses (from `homestack.env`): the icons, and the links in *Heute* |
| `PORT` | 3074 | |
| `DATA_DIR` | `/data` | Where `start.db` lives |
| `TZ` | `Europe/Berlin` | |

## Developing

Needs Node 24 or newer (it uses the built-in `node:sqlite`).

```sh
node ../../try.mjs all --sample   # every app with its sample data, linked to Start
npm run dev            # API on :3074, reads .env
npm run dev:web        # Vue with hot reload on :5174
npm test               # which apps are asked, how a broken one shows, the prefs, the modes and layouts (web/src/lib/modes.js)
```

`try.mjs` gives the apps started together fresh tokens and each other's addresses, so *Heute* works locally too. The page turns each app's answer into its rows in `web/src/today.js`.
