# Stapel

A self-hosted tracker for a comic collection: which comics you own, which you've read, and what's missing from a series. Made for German comics (albums, Taschenbücher, Hefte), and it works for American ones too. There is no reader; it only keeps track.

- **Add a series, see the gaps.** Search the [Grand Comics Database](https://www.comics.org) (GCD), add a series, and get its full issue list. Tap through the grid to mark what you own or have read, and the app shows what's missing ("Es fehlen 12: 3, 7–9, 21–28").
- **What's missing stands out:** in a series, the issues you don't own are grey and pale; in the settings (per device) that can be the ones you haven't read instead, or none.
- **Bulk entry for big collections.** Select by number range ("1-150, 152") and mark everything at once. A list view has one-tap toggles per issue.
- **Barcode scanner.** Scan with the phone camera: from the top of *Hinzufügen*, or on the phone from the scan icon at the top of *Start* and *Sammlung*. Known issues are found directly. For an unknown ISBN, the German National Library (DNB) or Open Library supplies title, volume and cover; you pick the matching GCD series once, and the code is remembered. Continuous mode marks known issues as owned and moves straight on to the next scan.
- **Variants and reprints** count towards their number. Owning any printing of #5 counts as owning #5. You can show them separately with the "Varianten" switch.
- **The collection** with chips for gaps, complete, unread and paused series (with counts), and publisher, language and format behind the filter button.
- **Search** on *Start* and *Sammlung* (`/` jumps there on a computer): series by name, publisher or notes, issues by title, creator, your notes, or series and number ("ltb 347"), ignoring case, accents and umlauts ("muller" finds "Müller"). In a long series (40 numbers or more) a number box next to the chips jumps straight to that issue.
- **Pause a series** (⋯ menu, "Sammeln pausieren") when you stopped collecting it: it stays in the collection with its marks, but its gaps no longer show under *Wünsche*.
- **Continue reading** (the next unread issue you own, per series) with a one-tap "Gelesen" (and Undo), and how much you read: this year, and per month for the last half year.
- On an issue: previous/next issue (also with ← →), notes that save as you type, and "Foto" takes a photo or picks one from the gallery.
- Wishlist ("Gekauft" with Undo), gaps across all series, ratings, cover photos, CSV/JSON export, and putting the JSON back.
- **Hand over the missing issues** of a series, or all gaps, to [To-do](../todo/) as a task with a checklist or to [Notizbuch](../notizbuch/) as a note, when those apps are listed in `HOMESTACK_APPS`.
- **Offline, to read:** in a comic shop without signal the app still opens and shows the pages as they were last loaded (start, collection, wishlist, the series and issues you opened, their covers), with an "Offline" note at the top. Marking needs the network again. Logging out deletes the kept copy.
- Installed on a phone, a long press on the icon offers "Scannen" and "Hinzufügen".
- **On Start**: the homestack home page ([Start](../start/)) shows what to read next on its *Heute*, and marks an issue read with one tap (see [On Start](#on-start)).
- German and English interface.

## Where the data comes from

| | Source | Notes |
|---|---|---|
| Series, issue lists, details, credits | GCD API | Free and maintained by volunteers. Data under CC BY-SA 4.0. |
| ISBN lookups | DNB, Open Library | No account needed |
| Covers | Comic Vine API, DNB and Open Library by ISBN, your own photos | All stored by Stapel. Comic Vine needs a free API key. GCD's scans can't be used: GCD doesn't allow servers to download them, and its image server forbids showing them on other sites (`Cross-Origin-Resource-Policy`) |

**GCD rate limits.** GCD throttles hard. In testing, anonymous requests were blocked for about 40 minutes after roughly 50 requests in an hour. With an account the limits are reportedly 20 per minute, 200 per hour and 2000 per day. **Create a free account** at comics.org and put it in `.env` as `GCD_EMAIL`/`GCD_PASSWORD`. Stapel counts its own requests and stays below the limits. Searches are cached for 3 days, and series lists are refreshed weekly.

Issue details (date, price, ISBN, credits) come from a waiting list that is worked through slowly in the background: at most 25 requests an hour without an account (100 with one, set with `GCD_BACKGROUND_PER_HOUR`), spread evenly over the hour. Your own searches count towards that, so the more you search, the slower it goes. Issues you own go first, then wanted ones; "Details dieser Serie zuerst" in a series' ⋯ menu moves that series to the front. A series page shows how many issues are still waiting and roughly when they'll be done, and waiting issues have an hourglass. Issues whose details bring an ISBN get their cover from the DNB or Open Library. A big series takes a while: Lustiges Taschenbuch's ~600 numbers take about a day without an account. When GCD's limit is reached anyway, the app says when GCD is available again. Your collection keeps working in the meantime.

Adding a series costs **one** request, however many issues it has. Searching costs 1–5 requests, because GCD can't filter by language: Stapel reads its result pages until it has enough matches in the chosen languages.

## Deploy

```sh
cp .env.example .env        # set ADMIN_PASSWORD, COMICVINE_API_KEY, GCD_EMAIL, GCD_PASSWORD, PORT
docker compose up -d --build
```

The app listens on `127.0.0.1:$PORT`. Put nginx in front of it with HTTPS (see `deploy/`). HTTPS is required for the camera. Without Authelia, the first start creates your account from `ADMIN_USER` / `ADMIN_PASSWORD`. Behind Authelia (`AUTH_PROXY_SECRET` or `HOMESTACK_AUTH_PROXY_SECRET`, see the [design kit](../../kit/README.md#login)), set `AUTH_PROXY_USERS` to your login (one collection per instance — if someone else wants their own comic collection, run a second container with its own data volume, port and `AUTH_PROXY_USERS`).

**Update:** `docker compose up -d --build`. The data lives in the `stapel-data` volume (`stapel.db` plus `covers/`).

**Backup:** back up `stapel.db` with `sqlite3 stapel.db ".backup …"`, along with the `covers/` folder from the volume.

**Restore from the app:** the JSON export holds your marks and your series, not the catalogue, and *Sicherung zurückholen* in the settings puts them back (`POST /api/restore`). Your marks (owned, read, wanted, rating, notes) are then **exactly the file's**, and so are which series are paused and their Comic Vine links; scanned barcodes come back with their issues, and collected series without a single mark come back too. On the way, every issue loses its marks, and each line finds its issue again by its GCD id, or else by series, number and variant. A series or issue that isn't here is made: a GCD series with just the issues in the file, which the background sync then fills in from GCD (with covers after it, like any series you add); a series made by hand with its numbers. Every series with a line in the file is in the collection afterwards; series, issues and covers already here stay. A file of another app or a damaged one is turned away before anything changes.

## Using it

**Entering an existing collection.** For each series: search it under *Hinzufügen*, add it, switch "Antippen" to *Besitz*, and tap what you own. For long runs, use the select button (☑) with a range like `1-200`. Scanning is the faster way to enter albums and books that have an ISBN.

**When GCD doesn't have a series:** "Selbst anlegen" creates a series by hand with numbers like `1-50`. Any series can get extra issues from its ⋯ menu.

**Covers:** come from [Comic Vine](https://comicvine.gamespot.com/api/) (free API key as `COMICVINE_API_KEY`). Each series is linked to a Comic Vine series: automatically when one clearly fits (same start year, similar number of issues, same publisher), otherwise pick it on the series page ("Auswählen", or "Comic-Vine-Serie für Cover" in the ⋯ menu). Covers are matched by number and downloaded in the background, about one every 2 seconds, so Lustiges Taschenbuch's 616 covers take about 20 minutes. Reprints and variants keep a placeholder. Issues without a Comic Vine cover but with an ISBN get one from the DNB or Open Library. "Foto" on an issue page takes your own, and it is never replaced.

## On Start

[Start](../start/) asks `GET /api/link/today` server to server over the shared Docker network, with the token from `HOMESTACK_LINK_SECRET` (or `LINK_TOKEN` here, the same as Start's `STAPEL_LINK_TOKEN`). It gets the first 5 of *Continue reading* (series, number, title, cover, a link to the issue) and how many issues you own and haven't read. A tick there marks the issue read (`POST /api/link/done`), with an undo (`/api/link/undo`). nginx answers `/api/link/` from outside with a 404.

Start's search asks `GET /api/link/search?q=` (the same token): series in your collection by name (with publisher and years) and issues by title (with series and number, and the cover), ignoring case, accents and umlauts; at most 6, the name starting with it first, and how many more there are.

## Configuration

| Variable | Default | |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / – | Your account, created when there is none |
| `AUTH_PROXY_SECRET` | – | Log in through Authelia instead of Stapel's own account (or `HOMESTACK_AUTH_PROXY_SECRET` in `homestack.env`) |
| `AUTH_PROXY_USERS` | – | Behind Authelia: who may come in (e.g. `felix`; or `HOMESTACK_AUTH_PROXY_USERS` in `homestack.env`) |
| `GCD_EMAIL` / `GCD_PASSWORD` | – | GCD account for higher rate limits (recommended) |
| `COMICVINE_API_KEY` | – | Comic Vine API key for covers (recommended) |
| `GCD_PER_MINUTE` / `_HOUR` / `_DAY` | 20 / 200 / 2000 (without account: 10 / 40 / 400) | GCD limits Stapel stays under |
| `GCD_BACKGROUND_PER_HOUR` | 100 (without account: 25) | Requests per hour for covers and refreshes in the background, your searches included |
| `LINK_TOKEN` | – | Start's token for its *Heute* (with `HOMESTACK_LINK_SECRET` not needed). Unset: `/api/link/` answers 404 |
| `RESYNC_DAYS` | 7 | How often collected series are checked for new issues |
| `PORT` | 3067 | |
| `DATA_DIR` | `/data` | Where `stapel.db` and `covers/` live |

## Developing

Needs Node 24 or newer (it uses the built-in `node:sqlite`).

```sh
npm install
cp .env.example .env    # set ADMIN_PASSWORD, DATA_DIR=./data and your GCD account
npm run dev            # API on :3067, reads .env
npm run dev:web        # Vue with hot reload on :5167
```

`npm run build` builds the frontend into `dist/`, which the server serves when it exists.

Code map: `server/gcd.js` is the rate-limited, cached GCD client. `server/catalog.js` imports series and issues and runs the background worker. `server/isbn.js` does the DNB/Open Library lookups. `server/comicvine.js` is the Comic Vine client and `server/covers.js` links series to it and downloads covers. `server/db.js` holds all SQL, and `server/server.js` the routes. Login, the frame with its navigation and the base styles come from the [design kit](../../kit/README.md) (`server/kit`, `web/src/kit`, copied by `node kit/sync.mjs`). The Vue app is in `web/src` (`views/` per page, `i18n.js` for the German and English texts). `npm run icons` regenerates the app icons.
