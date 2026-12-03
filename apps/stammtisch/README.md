# Stammtisch

A self-hosted notebook for your friends: who they are, what you did together, what you have planned. For one person; nobody else sees it.

- **Friends** with photo, birthday (the year is optional), address with a Google Maps link, how you met, circles ("Uni", "Klettern") and things worth knowing such as "partner: Lisa", "vegetarian", "shoe size 44", grouped into family, work, hobbies, food and other.
- **Everything you do together** in one list: meetups, calls, trips, parties, and notes about their lives ("got a new job"). Each one is an *idea* (no date yet), *planned*, *happened* or *cancelled*. A plan whose day has passed asks on the home page whether it happened.
- **Timeline** across all friends, or per friend, filterable by friend, circle, kind and text. The home page shows what is coming up, birthdays in the next 30 days, who you wanted to get in touch with more often, and what happened on this day in earlier years.
- **Gift ideas** per friend, and what you already gave them.
- **WhatsApp**: copy or share messages into Stammtisch and get a pre-filled event. Date, time and people are guessed ("Samstag 19 Uhr", "morgen", "am 24.11.", "tomorrow at 7pm").
- **Reminders** as push notifications: birthdays a week before (with your gift ideas) and on the day, plans the day before, and friends you haven't been in touch with for longer than you set.
- **Calendar feed**: a secret ICS address with plans, the last two years and birthdays for your phone's calendar.
- **On a computer** the tabs move into a bar across the top, the home page puts plans, birthdays and friends to get in touch with side by side, and a friend or an event opens beside the list (friends, timeline, home) so you keep your place. `/` jumps to the search, `Esc` closes what's open beside it. Copied WhatsApp messages can be pasted anywhere with Ctrl+V.
- **To-do**: with [To-do](../todo/) set up, a friend's page lists the tasks about them (`@Anna` in To-do) and *In To-do* starts a new one (see below).
- **Fernweh**: with [Fernweh](../fernweh/) set up, your friends appear on its map, and a friend's page links to them there (see below).
- German and English interface, JSON export, and *Sicherung zurückholen* to put such a file back (below).

## WhatsApp

WhatsApp has no API for personal accounts, so Stammtisch works with what the app offers:

| | How | What you get |
|---|---|---|
| Copy on the phone | Long-press messages in a chat, select more, *Copy*, then *Aus WhatsApp* → *Einfügen* in Stammtisch | A draft event. With more than one message the copy includes date and sender, so "morgen" counts from when it was written and the sender becomes the friend |
| Copy on the computer | In WhatsApp Web or Desktop, select messages with the mouse, Ctrl+C, then Ctrl+V anywhere in Stammtisch (outside a text field) | The same. On a friend's page that friend is added |
| Share | Install Stammtisch on an Android phone (browser menu → *Add to home screen*), then share text to *Stammtisch* | The same, straight from the share menu |

Senders are matched to friends by full name, nickname, a first name only one friend has, or the phone number. Your own messages are recognised by your display name and the names under Settings → WhatsApp. iPhones can't share to web apps; copying and pasting works there.

## Deploy

```sh
cp .env.example .env        # set ADMIN_PASSWORD, VAPID_SUBJECT, PORT
docker compose up -d --build
```

The app listens on `127.0.0.1:$PORT`. Put nginx in front of it with HTTPS (see `deploy/`); push notifications and installing the app need HTTPS. The first start creates the account `ADMIN_USER`.

**Login through Authelia:** `deploy/friends.fdahle.de.conf` is the version behind the homestack Authelia login (with a second factor, see [deploy/README.md](../../deploy/README.md#one-login-for-all-apps)). Set `AUTH_PROXY_SECRET` in `.env` and the same value in `/etc/nginx/homestack-secrets/stammtisch.conf`. Stammtisch then takes the user from Authelia and makes an account for them the first time; your friends and everything else don't belong to an account, so they all stay. Only the language and display name start fresh (set them under Settings), and push reminders use the language of the newest account. The calendar feed `/ics/…` stays reachable for calendar apps through Authelia's bypass rule for it ([deploy/authelia.yml](../../deploy/authelia.yml)).

**Update:** `docker compose up -d --build`. The data lives in the `stammtisch-data` volume (`stammtisch.db` plus `photos/`).

**Backup:** back up `stammtisch.db` with `sqlite3 stammtisch.db ".backup …"`, along with the `photos/` folder from the volume.

**Restore from the app:** *Sicherung zurückholen* in the settings takes a file from *Export* (`POST /api/restore`) and **replaces** everything: friends, circles, facts, events and gifts are then exactly what the file has, with the same ids, so To-do's tasks about a friend and Fernweh's people still find them. Push subscriptions, reminders already sent and the settings stay. Photos are files and not in the export: a friend whose photo is in `photos/` keeps it, the others come back without one, and photos no friend has any more are deleted. A file of another app or a damaged one is turned away before anything changes.

## Using it

**Reminders** are switched on per device under Settings → *Erinnerungen*. On a phone, install Stammtisch to the home screen first. They go out once a day from `REMINDER_HOUR`. The keys for web push are made on the first start and kept in the database.

**Calendar:** Settings → *Kalender* shows the feed's address. Subscribe to it in your calendar app (Google Calendar: *Other calendars* → *From URL*). Anyone with the address can read it, so it holds only titles, places, dates, who is coming and birthdays without the year, never your notes; *Neue Adresse* replaces it.

**"Get in touch every …"** on a friend counts meetups, calls, trips and parties as contact. A plan with them stops the reminder.

## Fernweh

[Fernweh](../fernweh/) (your saved places) can show your friends on its map. It asks Stammtisch for them over a small API, server to server:

`GET /api/link/people` with `Authorization: Bearer <LINK_TOKEN>` answers `{ "people": [{ "id", "name", "nickname", "city", "address", "archived", "updated_at" }] }` for all friends. Nothing else of theirs leaves Stammtisch this way: no phone numbers, e-mail addresses, birthdays or notes. Without `LINK_TOKEN` the API isn't there (404); a missing or wrong token gets a 401. It doesn't go through the login (Fernweh has none in Stammtisch), so the token is the only key: make it long.

1. Make a secret, `openssl rand -hex 32`, and put it into Stammtisch's `.env` as `LINK_TOKEN` and into Fernweh's as `STAMMTISCH_LINK_TOKEN`.
2. Fernweh reaches Stammtisch over a shared Docker network, not through nginx. Create it once, `docker network create homestack`, and put a `docker-compose.override.yml` next to Stammtisch's `docker-compose.yml`:

   ```yaml
   services:
     stammtisch:
       networks: [default, homestack]
   networks:
     homestack:
       external: true
   ```

   Fernweh joins the same network and calls `http://stammtisch:3000`.
3. With Fernweh in `HOMESTACK_APPS` ([kit](../../kit/README.md#the-other-apps)), or `FERNWEH_URL` (e.g. `https://places.fdahle.de`) in Stammtisch's `.env`, a friend's page with an address or city links *Auf der Karte* to `<Fernweh>/?stammtisch=<id>`, which opens them on Fernweh's map.
4. `docker compose up -d` in both.

## To-do

With [To-do](../todo/) in `HOMESTACK_APPS` ([kit](../../kit/README.md#the-other-apps)), a friend's page gets *Aufgaben* with *In To-do*: it opens To-do with a new task about them. To list their tasks there too, and for To-do's `@Anna`, the two servers ask each other over the shared Docker network (`homestack`, as for Fernweh), each way with its own token:

| | Stammtisch's `.env` | To-do's `.env` |
|---|---|---|
| To-do asks for your friends' names | `LINK_TOKEN=<token A>` (next to Fernweh's, separated by a space) | `STAMMTISCH_URL=http://stammtisch:3000`, `STAMMTISCH_LINK_TOKEN=<token A>` |
| Stammtisch asks for a friend's tasks | `TODO_URL=http://todo:3000`, `TODO_LINK_TOKEN=<token B>` | `LINK_TOKEN=<token B>` |

Stammtisch asks for the tasks of the To-do account with the same name as yours here (behind Authelia that's so by itself), or `TODO_USER`. To-do uses the same people API as Fernweh (below: names, nicknames, city and address) and keeps only the names and nicknames.

## Start

The home page ([Start](../start/)) shows what's coming up with friends on its *Heute*. It asks `GET /api/link/today` with its own token, next to the others in `LINK_TOKEN`, over the same Docker network, and gets the plans and birthdays of the next 14 days, 8 of each: a plan's title, day, time and who comes (first names), a birthday's name, day and the age they turn (not the birth date), and for each a link into Stammtisch. No places, notes or contact details.

Start's search field asks `GET /api/link/search?q=…` (2 to 100 characters) the same way and gets at most 6 friends and plans that have the words, case, accents and umlauts aside: friends by name, nickname or city (their name and city; archived ones last), plans and ideas by title (the title, day and time), each with a link into Stammtisch, and `more` counts the rest. No phone numbers, e-mail, addresses, birthdays or notes.

## Termine

The calendar ([Termine](../termine/)) asks `GET /api/link/calendar?from=…&to=…` (at most 120 days) the same way and gets the plans and birthdays in those days, with the same few fields as Start: no places, notes, contact details or birth dates.

## Configuration

| Variable | Default | |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / – | Your account, created when there is none |
| `REMINDER_HOUR` | 9 | Push reminders go out from this hour on (server time, `TZ`) |
| `VAPID_SUBJECT` | `mailto:stammtisch@localhost` | Contact address for the browsers' push services (`mailto:` or `https:`) |
| `PORT` | 3068 | |
| `DATA_DIR` | `/data` | Where `stammtisch.db` and `photos/` live |
| `TZ` | `Europe/Berlin` | Decides what "today" is |
| `AUTH_PROXY_SECRET` | – | Log in through Authelia instead of Stammtisch's own account (see the [design kit](../../kit/README.md#login)) |
| `AUTH_PROXY_USERS` | – | Behind Authelia: the logins that may come in, comma-separated (`felix`); nobody else, even if a rule there is too wide |
| `LINK_TOKEN` | – | The secrets of the apps that may ask Stammtisch (Fernweh, To-do: `STAMMTISCH_LINK_TOKEN` there; Start, Termine), separated by spaces; unset = no API |
| `TODO_URL` / `TODO_LINK_TOKEN` / `TODO_USER` | – | To-do on the Docker network and a token in its `LINK_TOKEN`, for a friend's tasks; the To-do account (default: your name here) |
| `FERNWEH_URL` | – | Fernweh's address, for the *Auf der Karte* link on a friend's page; unset = its address in `HOMESTACK_APPS`, or no link |

## Developing

Needs Node 24 or newer (it uses the built-in `node:sqlite`).

```sh
npm install
cp .env.example .env    # set ADMIN_PASSWORD and DATA_DIR=./data
npm run dev            # API on :3068, reads .env
npm run dev:web        # Vue with hot reload on :5168
npm test               # dates, WhatsApp, birthdays, the link API for Fernweh, To-do and Start, the kit's login
```

`npm run build` builds the frontend into `dist/`, which the server serves when it exists.

Code map: `server/db.js` holds all SQL, `server/server.js` the routes. `server/dates.js` finds dates and times in German and English text, `server/whatsapp.js` reads copied messages, matches senders to friends and builds draft events. `server/friends.js` works out birthdays and who is overdue, `server/reminders.js` sends the push notifications, `server/ics.js` writes the calendar feed, `server/link.js` is the API for Fernweh, To-do and Start. The Vue app is in `web/src` (`views/` per page, `i18n.js` for the German and English texts); `web/public/sw.js` shows push messages and takes shares: the manifest POSTs them to `/share`, the service worker keeps the text in a cache and `views/ShareView.vue` picks it up, so shared chats stay out of URLs and logs. `npm run icons` regenerates the app icons.

The layout, login and common components come from the homestack [design kit](../../kit/): the files in `web/src/kit/`, `server/kit/` and `scripts/kit/` are copies. Change them in `kit/` and run `node kit/sync.mjs` from the repository root.
