# Termine

Your calendars in one place, read only: the work calendar from Outlook, the private one from Google or iCloud, and what the homestack apps have on (due tasks, plans and birthdays, trips). Private and work kept apart. For one person: you.

- **Your calendars by their ICS address** ("publish calendar" in Outlook, "secret address in iCal format" in Google, a public iCloud calendar). Each one is *private* or *work*, with a colour. Fetched again every 15 minutes; when a fetch fails, the last copy stays and the settings say why. The address stays on the server: the page only ever sees its start.
- **Repeats done right:** weekly and monthly series, single days left out, single occurrences moved, cancelled meetings left out, all-day events over several days, and the calendar's own time zones (also Outlook's "W. Europe Standard Time"), summer time included. All read with [ical.js](https://github.com/kewisch/ical.js).
- **From the apps,** over the Docker network: due tasks from [To-do](../todo/), plans and birthdays from [Stammtisch](../stammtisch/), trips and planned places from [Fernweh](../fernweh/). Each in a mode of your choice (private, work, both, off); at work To-do sends only its work area ("Arbeit", in the settings). A tap opens the entry in its app.
- **List, week and month.** The list (the phone's default) day by day; the week (the computer's) as an hour grid with overlapping meetings side by side and a line for now; the month with up to three per day (dots on the phone). ← → and `t` on a keyboard.
- **Alle · Privat · Arbeit** at the top: everything, or one side only.
- **Meetings:** a Teams, Zoom, Meet or Webex link in an event becomes a *Teilnehmen* button, in the list and in the event.
- **On Start:** today's appointments still to come and tomorrow's, for Start's mode (only your calendars; Start shows the apps' own cards itself).
- German and English, light and dark, the kit's look on the phone and on a computer, installable.

Not yet: notes on an event (in Notizbuch), events of your own, one combined feed for the phone's calendar app.

## Where to find the ICS address

- **Outlook / Microsoft 365:** Settings → Calendar → Shared calendars → *Publish a calendar* → pick the calendar and "Can view all details" → *Publish* → copy the **ICS** link. If your organisation doesn't allow publishing, that option is missing. If your work calendar already shows in Google Calendar via "From URL", that is this link.
- **Google:** Settings → the calendar on the left → *Integrate calendar* → **Secret address in iCal format**.
- **iCloud:** in the Calendar app, share the calendar → *Public Calendar* → copy the link (`webcal://…` works).

Anyone with such an address can read the calendar: it stays in Termine's database and is never sent to the page.

## Deploy

```sh
cp .env.example .env        # ADMIN_USER, or AUTH_PROXY_SECRET + AUTH_PROXY_USERS
docker compose up -d --build
```

The app listens on `127.0.0.1:$PORT` (3076). [deploy/calendar.fdahle.de.conf](deploy/calendar.fdahle.de.conf) is the nginx configuration behind the homestack Authelia login; it answers `/api/link/` from outside with a 404. Add `termine=https://calendar.fdahle.de` to `HOMESTACK_APPS` so the other apps' switchers and Start show it.

**The apps:** with `HOMESTACK_LINK_SECRET` in `homestack.env`, Termine asks To-do, Stammtisch and Fernweh (each listed in `HOMESTACK_APPS`) at their containers, and Start asks Termine; all of them join the Docker network `homestack` ([deploy/](../../deploy/README.md#apps-that-talk-to-each-other)). Without the secret: `TODO_LINK_TOKEN`, `STAMMTISCH_LINK_TOKEN`, `FERNWEH_LINK_TOKEN` here (each also in that app's `LINK_TOKEN`), and Start's `TERMINE_LINK_TOKEN` in `LINK_TOKEN` here.

**Update:** `docker compose up -d --build`. The volume `termine-data` holds `termine.db`: the account, your calendars and their last copies.

## How it asks the apps

`GET /api/link/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` (at most 120 days), server to server with the link token, answered by To-do, Stammtisch and Fernweh with `{ events: [{ id, title, date, end_date?, time, detail, kind, path }] }`: days, an optional time, a line to show, what it is (task, plan, birthday, trip, place) and the path that opens it in the app. Only those fields: no notes, addresses of friends or birth dates. To-do takes `&area=` for work mode.

Start asks Termine `GET /api/link/today?mode=private|work` → `{ today, events: [{ uid, title, start, end, all_day, location, meeting }], more }`.

## Configuration

| Variable | Default | |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / – | Your account, created when there is none |
| `AUTH_PROXY_SECRET` / `AUTH_PROXY_USERS` | – | Log in through Authelia instead (see the [design kit](../../kit/README.md#login)); let only yourself in |
| `FEED_MINUTES` | 15 | How often your calendars are fetched again |
| `FETCH_FEEDS` | 1 | `0`: never fetch (what's saved stays; the sample data uses this) |
| `TODO_LINK_TOKEN`, `STAMMTISCH_LINK_TOKEN`, `FERNWEH_LINK_TOKEN` | – | The apps in the calendar (with `HOMESTACK_LINK_SECRET` not needed) |
| `TODO_URL`, … | `http://<app>:3000` | Where Termine reaches the app |
| `LINK_TOKEN` | – | Start's token for its card (with `HOMESTACK_LINK_SECRET` not needed) |
| `HOMESTACK_APPS` | – | The apps and their public addresses (from `homestack.env`): links into them |
| `PORT` | 3076 | |
| `DATA_DIR` | `/data` | Where `termine.db` lives |
| `TZ` | `Europe/Berlin` | The time zone the calendar is shown in |

## Developing

Needs Node 24 or newer (it uses the built-in `node:sqlite`).

```sh
node ../../try.mjs termine todo stammtisch fernweh start --sample   # two made-up calendars, linked to the apps
npm run dev            # API on :3076, reads .env
npm run dev:web        # Vue with hot reload on :5176
npm test               # reading ICS (Outlook and Google), modes and apps, the week layout
npm run icons          # the app icons, from scripts/make-icons.js
```

The sample (`scripts/sample.js`) has a work calendar as Outlook publishes it (a stand-up every weekday with a day left out and one moved, Teams links, a conference) and a private one as Google does, dated around today. Code map: `server/ics.js` reads a calendar and expands it, `server/feeds.js` fetches, `server/events.js` puts calendars and apps together, `server/server.js` the routes; in `web/src`, `lib/calendar.js` the date math and the week layout, `store.js` the page's state, `components/` the list, week, month and an event's sheet.
