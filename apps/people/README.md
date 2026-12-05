# People

A self-hosted notebook for the people in your life, friends and colleagues alike: who they are, what they work on, what you want to remember about them, and what you did or have planned together. Meant to help you remember people better, not to manage them: no pipelines, no scores. For one person; nobody else sees it. (It used to be called Stammtisch and only held friends.)

- **People** with photo, relationship (*Freund*, *Kollege*, *Familie*, *Sonstige*), role and company, birthday (the year is optional), address with a Google Maps link, how you met, circles ("Arbeit", "Uni", "Klettern") and things worth knowing such as "partner: Lisa", "Team Platform", "vegetarian", grouped into family, work, hobbies, food and other. Role and company show under the name wherever they are filled.
- **The list** filters by relationship (Freunde, Kollegen, Familie, only shown once someone isn't a friend), by circle and the archive, and sorts by name, last seen, *longest not seen* (the overdue ones first, then whoever you haven't been in touch with the longest) or the next birthday. Its search looks at everything you know about someone: name, nickname, company, role, city, address, how you met, notes, the things worth knowing and gift ideas, every word anywhere, case, accents, umlauts and ß aside.
- **Everything you do together** in one list: meetups, calls, trips, parties, and notes about their lives ("switched teams"). Each one is an *idea* (no date yet), *planned*, *happened* or *cancelled*. A plan whose (last) day has passed asks on the home page whether it happened; a trip over several days stays under *Demnächst* until its last day.
- **Kontakt notieren** on a person's page: one tap for a coffee, lunch, 1:1, meetup, call or message today, with an undo. For more, the full form.
- **Photos of an event**, made small in the browser, at most 20 per event.
- **Timeline** across everyone, or per person, filterable by person, circle, kind and text. The home page shows what is coming up, birthdays in the next 30 days (with how many gift ideas you have), who you wanted to get in touch with more often, ideas (all of them, five at first), and what happened on this day in earlier years.
- **Year in review** (the chart on the timeline): how often you met, called and travelled that year, with whom most, who you met for the first time, the trips and the places you went most, month by month.
- **Gift ideas** per person, with occasion and the day it was given, both editable; the gift button on the home page lists all ideas, the next birthday first. Gifts and ideas stay folded away on the pages of people that have none, so a colleague's page stays calm.
- **WhatsApp**: copy or share messages into People and get a pre-filled event. Date, time and people are guessed ("Samstag 19 Uhr", "morgen", "am 24.11.", "tomorrow at 7pm").
- **Reminders** as push notifications: birthdays a week before (with your gift ideas) and on the day, plans the day before, and people you haven't been in touch with for longer than you set (only where you set it).
- **Calendar feed**: a secret ICS address with plans, the last two years and birthdays for your phone's calendar.
- **On a computer** the tabs move into a bar across the top, the home page puts plans, birthdays and people to get in touch with side by side, and a person or an event opens beside the list (people, timeline, home) so you keep your place. `/` jumps to the search, `Esc` closes what's open beside it. Copied WhatsApp messages can be pasted anywhere with Ctrl+V.
- **To-do**: with [To-do](../todo/) set up, a person's page lists the tasks about them (`@Anna` in To-do) and *In To-do* starts a new one (see below).
- **Fernweh**: with [Fernweh](../fernweh/) set up, your people appear on its map, a person's page links to them there, and an event's place links to Fernweh's map (`<Fernweh>/?q=<place>`).
- **Settings** as grouped rows: reminders, circles (rename, merge by giving the name of another, or remove; the people stay), calendar, WhatsApp, vCard import and export, JSON export with or without photos, and *Sicherung zurückholen* (below).
- German and English interface.

## WhatsApp

WhatsApp has no API for personal accounts, so People works with what the app offers:

| | How | What you get |
|---|---|---|
| Copy on the phone | Long-press messages in a chat, select more, *Copy*, then *Aus WhatsApp* → *Einfügen* in People | A draft event. With more than one message the copy includes date and sender, so "morgen" counts from when it was written and the sender becomes the person |
| Copy on the computer | In WhatsApp Web or Desktop, select messages with the mouse, Ctrl+C, then Ctrl+V anywhere in People (outside a text field) | The same. On a person's page that person is added |
| Share | Install People on an Android phone (browser menu → *Add to home screen*), then share text to *People* | The same, straight from the share menu |

Senders are matched to people by full name, nickname, a first name only one person has, or the phone number. Your own messages are recognised by your display name and the names under Settings → WhatsApp. iPhones can't share to web apps; copying and pasting works there.

## vCard

Settings → *Kontakte als vCard exportieren* writes everyone not archived into one `.vcf` file (vCard 3.0: name, nickname, company, role, phone, e-mail, address, birthday, circles and the relationship as categories, notes) for a phone, Google Contacts or iCloud. *Kontakte aus vCard importieren* reads such a file (vCard 2.1, 3.0 or 4.0, also from Outlook and Android) and adds everyone whose name isn't here yet, so the same file twice adds nobody. A category "colleague", "Kollege" or "Arbeit" makes them a colleague, "family" or "Familie" family; a birthday that doesn't exist or lies ahead is left out.

## Deploy

```sh
cp .env.example .env        # set ADMIN_PASSWORD, VAPID_SUBJECT, PORT
docker compose up -d --build
```

The app listens on `127.0.0.1:$PORT`. Put nginx in front of it with HTTPS (see `deploy/`); push notifications and installing the app need HTTPS. The first start creates the account `ADMIN_USER`.

**Login through Authelia:** `deploy/people.fdahle.de.conf` is the version behind the homestack Authelia login (with a second factor, see [deploy/README.md](../../deploy/README.md#one-login-for-all-apps)). Set `AUTH_PROXY_SECRET` in `.env` and the same value in `/etc/nginx/homestack-secrets/people.conf`. People then takes the user from Authelia and makes an account for them the first time; your people and everything else don't belong to an account, so they all stay. Only the language and display name start fresh (set them under Settings), and push reminders use the language of the newest account. The calendar feed `/ics/…` stays reachable for calendar apps through Authelia's bypass rule for it ([deploy/authelia.yml](../../deploy/authelia.yml)).

**Coming from Stammtisch:** the container is now `people`, the volume `people-data`, the address `people.fdahle.de`. On the first start an existing `stammtisch.db` in the data folder becomes `people.db`, and backups from Stammtisch can still be put back. The steps on the server (volume, nginx, Authelia, `homestack.env`) are in [dev/TODO.md](../../dev/TODO.md). The calendar feed has a new address with the new domain: subscribe again.

**Update:** `docker compose up -d --build`. The data lives in the `people-data` volume (`people.db` plus `photos/`).

**Backup:** back up `people.db` with `sqlite3 people.db ".backup …"`, along with the `photos/` folder from the volume, or keep *Export mit Fotos* from the settings, which holds everything in one file.

**Restore from the app:** *Sicherung zurückholen* in the settings takes a file from *Export* (`POST /api/restore`, up to 100 MB; with many photos back up the volume instead) and **replaces** everything: people, circles, facts, events, their photos and gifts are then exactly what the file has, with the same ids, so To-do's tasks about someone and Fernweh's people still find them. Push subscriptions, reminders already sent and the settings stay. A file from *Export mit Fotos* brings the photo files back; from the plain *Export* a person or event whose photo is in `photos/` keeps it, the others come back without one. Photos nobody and no event has any more are deleted. A file of another app or a damaged one is turned away before anything changes. The nginx site allows bodies up to 100 MB for this.

## Using it

**Reminders** are switched on per device under Settings → *Erinnerungen*. On a phone, install People to the home screen first. They go out once a day from `REMINDER_HOUR`. The keys for web push are made on the first start and kept in the database.

**Calendar:** Settings → *Kalender* shows the feed's address. Subscribe to it in your calendar app (Google Calendar: *Other calendars* → *From URL*). Anyone with the address can read it, so it holds only titles, places, dates, who is coming and birthdays without the year, never your notes; *Neue Adresse* replaces it.

**"Get in touch every …"** on a person counts meetups, calls, trips and parties as contact. A plan with them stops the reminder.

## The other apps

The other homestack apps ask People over a small API, server to server, over the shared Docker network (never through nginx or Authelia). With `HOMESTACK_LINK_SECRET` in `homestack.env` and People listed in `HOMESTACK_APPS` as `people` ([deploy/README.md](../../deploy/README.md#apps-that-talk-to-each-other)) this needs nothing else. Otherwise `LINK_TOKEN` holds one secret per asking app (`openssl rand -hex 32` each), separated by spaces, and each of them has it as `PEOPLE_LINK_TOKEN` (the apps still read their old `STAMMTISCH_LINK_TOKEN`). Without a token the API isn't there (404); a missing or wrong token gets a 401. It comes before the login, so the token is the only key: make it long. All endpoints are described in `server/link.js`.

On its own, without homestack.env, put a `docker-compose.override.yml` next to People's `docker-compose.yml` to join the network (`docker network create homestack` once); the others call `http://people:3000`:

```yaml
services:
  people:
    networks: [default, homestack]
networks:
  homestack:
    external: true
```

### Fernweh and Stammbaum

`GET /api/link/people` answers `{ "people": [{ "id", "name", "nickname", "city", "address", "archived", "updated_at" }] }` for everyone. Nothing else of theirs leaves People this way: no phone numbers, e-mail addresses, birthdays or notes. [Fernweh](../fernweh/) puts them on its map; with Fernweh in `HOMESTACK_APPS` ([kit](../../kit/README.md#the-other-apps)), or `FERNWEH_URL` (e.g. `https://places.fdahle.de`) in `.env`, a person's page with an address or city links *Auf der Karte* to `<Fernweh>/?people=<id>`, and an event's place to `<Fernweh>/?q=<place>`. [Stammbaum](../stammbaum/) uses the same list to link a relative to their page here when the names match.

### To-do

With [To-do](../todo/) in `HOMESTACK_APPS`, a person's page gets *Aufgaben* with *In To-do*: it opens To-do with a new task about them. To list their tasks there too, People asks To-do (`TODO_URL=http://todo:3000`, `TODO_LINK_TOKEN`, or the shared secret) for the tasks of the To-do account with the same name as yours here (behind Authelia that's so by itself), or `TODO_USER`. To-do uses the people API above for `@Anna` and keeps only the names and nicknames.

### Start and Termine: work and private

The home page ([Start](../start/)) shows what's coming up on its *Heute*: `GET /api/link/today` gives the plans and birthdays of the next 14 days, 8 of each (a plan's title, day, time and who comes by first name; a birthday's name, day and the age they turn, not the birth date), and under `open` up to 5 plans of the last 30 days that still wait for "did it happen?". Start can answer them with `POST /api/link/settle` and `{ "id": 12, "status": "done" | "cancelled" }`. Its search asks `GET /api/link/search?q=…` (2 to 100 characters) and gets at most 6 people and plans that have the words: people by name, nickname, company, role or city (with role and company, else the city; archived ones last), plans and ideas by title. The calendar ([Termine](../termine/)) asks `GET /api/link/calendar?from=…&to=…` (at most 120 days) for the plans and birthdays in those days. None of them gets places, notes, facts or contact details.

Start and Termine have a work and a private side, and pass `?mode=work` or `?mode=private` to all three: work is only colleagues and the plans with at least one colleague, private everyone else and the plans with at least one person who isn't a colleague (or nobody yet). A plan with a colleague and a friend is on both sides; without a mode everything comes.

## Configuration

| Variable | Default | |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / – | Your account, created when there is none |
| `REMINDER_HOUR` | 9 | Push reminders go out from this hour on (server time, `TZ`) |
| `VAPID_SUBJECT` | `mailto:people@localhost` | Contact address for the browsers' push services (`mailto:` or `https:`) |
| `PORT` | 3068 | |
| `DATA_DIR` | `/data` | Where `people.db` and `photos/` live |
| `TZ` | `Europe/Berlin` | Decides what "today" is |
| `AUTH_PROXY_SECRET` | – | Log in through Authelia instead of People's own account (see the [design kit](../../kit/README.md#login)) |
| `AUTH_PROXY_USERS` | – | Behind Authelia: the logins that may come in, comma-separated (`felix`); nobody else, even if a rule there is too wide |
| `LINK_TOKEN` | – | The secrets of the apps that may ask People (Fernweh, To-do, Start, Termine, Stammbaum: `PEOPLE_LINK_TOKEN` there), separated by spaces; unset = the one from `HOMESTACK_LINK_SECRET`, or no API |
| `TODO_URL` / `TODO_LINK_TOKEN` / `TODO_USER` | – | To-do on the Docker network and a token in its `LINK_TOKEN`, for a person's tasks; the To-do account (default: your name here) |
| `FERNWEH_URL` | – | Fernweh's address, for the *Auf der Karte* links; unset = its address in `HOMESTACK_APPS`, or no link |

## Developing

Needs Node 24 or newer (it uses the built-in `node:sqlite`).

```sh
npm install
cp .env.example .env    # set ADMIN_PASSWORD and DATA_DIR=./data
npm run dev            # API on :3068, reads .env
npm run dev:web        # Vue with hot reload on :5168
npm test               # dates, WhatsApp, birthdays, vCard, backups, the year in review, the link API, the kit's login
```

`npm run build` builds the frontend into `dist/`, which the server serves when it exists. `node try.mjs people --sample` at the repository root starts it with sample data.

Code map: `server/db.js` holds all SQL, `server/server.js` the routes. `server/dates.js` finds dates and times in German and English text, `server/whatsapp.js` reads copied messages, matches senders to people and builds draft events. `server/friends.js` works out birthdays and who is overdue, `server/reminders.js` sends the push notifications, `server/ics.js` writes the calendar feed, `server/vcard.js` reads and writes `.vcf`, `server/photos.js` checks photo files, `server/link.js` is the API for the other apps. In the code and the database a person is still a `friend` (table `friends`, `/friend/12`), so links from other apps keep working. The Vue app is in `web/src` (`views/` per page, `i18n.js` for the German and English texts); `web/public/sw.js` shows push messages and takes shares: the manifest POSTs them to `/share`, the service worker keeps the text in a cache and `views/ShareView.vue` picks it up, so shared chats stay out of URLs and logs. `npm run icons` regenerates the app icons.

The layout, login and common components come from the homestack [design kit](../../kit/): the files in `web/src/kit/`, `server/kit/` and `scripts/kit/` are copies. Change them in `kit/` and run `node kit/sync.mjs` from the repository root.
