# Puls

Sport and health for one person: what you eat, how you train, your body and your habits. It's quick to log, works offline, and Garmin fills in what it can.

You write a meal the way you'd tell someone ("2 Brötchen mit Käse, Kaffee mit Milch"); Claude estimates kcal, protein and how good the meal was, and the day shows that against your target. A session is one tap on a sport. Garmin brings in your activities, sleep and the rest by itself, and your target follows what you burn. Habits and the weight are a tap on Heute, and the day shows up on [Start](../start/). Woche shows the week at a glance with a few gentle nudges, the trends over months, and your body measurements. The plan is in `dev/puls.md`, which stays local and isn't in the repository.

## Heute, Essen, Training, Woche

Four tabs. **Heute** is the day at a glance: on top the check-ins (your habits as buttons to tick off, with the days in a row, and the weight: tap, type, Enter), then food against the target with the meal line and today's meals, and the training of the week so far with today's sessions and the sport chips to log one. **Essen** and **Training** have the details (other days, mealtimes, weeks, gym sets); a row on Heute opens it there. On a computer, food and training sit side by side on Heute. **Woche** looks back (below).

## Woche: the week, trends and the body

Three pages under one tab, all worked out on the device from what it has (`web/src/lib/trends.js`), offline too.

- **Woche**: one week (this one, or back with the arrows). Food: the average kcal a day against the average target, how many days were in the range or over it, protein against its target and on how many days it was reached, and how good the food was (good / okay / poor, weighted by kcal); a bar per day against that day's target. A day counts once it's over: today's bar is pale and not in the averages. Training: sessions, minutes, distance, per sport, and the **load** (minutes × effort 1–5; without an effort it counts as 3) against the four weeks before. Garmin: average sleep (and its score), HRV, resting heart rate and steps, each against the four weeks before. The body measurements and the habits (done on how many days).
- **Nudges** on top of the week: at most three short notes, the things worth a look first, and a good word when there is one. They compare the week with the four before it: protein reached on half the days or fewer, over the target on most days, much food rated poor, much more training load than usual (+50 %) or none by Thursday after weeks with some, short nights (under 7 h), a resting heart rate 5 beats up or an HRV 10 % down, and the weight over four weeks against your goal (lose / gain). Nothing is sent anywhere.
- **Trends**: 3, 6 or 12 months, week by week: the weight (each weigh-in a dot, the 7-day average as the line), kcal and protein against the target, the share of good food, training load and minutes, and Garmin's sleep, HRV, resting heart rate and steps. One measure per chart, each only when there's something to draw; hover or tap a point to read it.
- **Körper**: weight, waist, hips, chest, upper arm, thigh and body fat, one value per day and kind (a second that day replaces the first). Each kind you have shows its curve, the change over 30 days, and its entries, each of which can go again (with undo). A Garmin weigh-in you correct becomes yours, so Garmin leaves it alone.

## Habits

Small things you want to do every day (water, stretching, vitamin D …), set up in the settings with an emoji. Heute shows them as buttons; a tick is per day, and the number is the days in a row (today still open doesn't break it). Without a habit, Heute shows none of this.

## Food

- **One line per meal.** Type it, press Enter. It's saved at once, offline too. The meal of the day (breakfast, lunch, dinner, snack) follows the clock unless you pick one.
- **Rough numbers.** Claude estimates kcal and protein (± 15 % is fine), the rest of the label (fat, saturated fat, carbohydrates, sugar, fibre, salt: under "Mehr Nährwerte" on the meal) and rates the meal good / okay / poor with a short reason. Correct any number with a tap; your numbers win (`estimate: manual`).
- **Your meal library.** Every meal you logged is remembered. While you type, the ones you had before come up, and one tap copies their numbers without asking Claude again. With the field empty, your usual meals for that time of day show as chips. A slot you haven't filled yet offers **"Wie gestern"**.
- **Your foods.** Single foods with their values (Settings → Lebensmittel, each with a page of its own): kcal and protein up front, the rest of a package's label folded away (fat, of which saturated, carbohydrates, of which sugar, fibre, salt), for one portion or per 100 g / 100 ml. A food may have a brand or shop ("AH to go"), a portion with its size ("Stück", 180 g: then the one gives the other) and a quality. Claude's parts of a meal become foods by themselves ("2 Brötchen" with 280 kcal: a Brötchen with 140; "150 g Quark": Quark per 100 g), and so does a meal of one part whose numbers you entered; you can add and change them by hand too, and sort them by kcal per 100 g or protein per 100 kcal. While you type, your foods come up for the part you're on, by name or brand: one tap puts it in, then the next part ("2 Brötchen, AH to go Club Sandwich, …"). A meal made only of your foods gets its numbers and its quality (weighted by kcal) from them at once, without Claude and offline too (`estimate: foods`). How many counts portions ("2x Ei", "½ Avocado", "2 Scheiben Brot"); how much ("150 g Quark", "0,3 l Milch") needs the values per 100 or the portion's size. For a meal with other parts too, Claude gets your values for the parts you have and keeps them.
- **The day:** kcal against a **range** (base + the goal's offset, from 10 % below to 5 % above), never a countdown. Protein is measured against your weight × g/kg. Food quality is weighted by kcal, so a coffee doesn't count like a dinner.
- **Export**: meals, sports and sessions, weight, habits, Garmin's days and the target (not the trash) as a JSON file, in the settings (`GET /api/export.json`).
- **Restore**: *Sicherung zurückholen* in the settings puts such a file back (`POST /api/restore`). It **replaces**: everything in the file comes back as it was (out of the trash too), the target with it, and what is here but not in the file goes into the trash (kept for `TRASH_DAYS`). Garmin's days are the exception: the file's come back, and later ones stay. Every device gets the result with its next sync. A file of another app or a damaged one is turned away before anything changes.

Only the meal's text and its slot go to Anthropic (`ANTHROPIC_API_KEY`, model `AI_MODEL`, by default `claude-opus-5-5` at low effort). Without a key, Puls works the same and you enter the numbers yourself. A meal written offline waits and is estimated once you're online.

## Training

- **One tap per session.** Tap a sport: the session is logged now, as long and as hard as last time, and opens so you can adjust it (duration, effort 1–5, distance, note). While you have few sports, a few ideas (Laufen, Gym, …) are offered; "Neue Sportart" makes your own with an emoji.
- **Gym sets, if you want them.** Exercises with sets (reps × kg). Each exercise shows what you did last time, and a new one starts with last time's sets, so a usual workout is mostly checking numbers.
- **By week.** Sessions grouped by week with the minutes per sport; filter by sport. Sports are renamed in the settings, and removed there once nothing uses them.

## Garmin

Connect once in the settings: your Garmin email and password, and the code if Garmin asks for one. The password goes to Garmin once and isn't kept; Puls keeps Garmin's login (OAuth tokens), encrypted with `GARMIN_SECRET`. It renews itself as long as Puls syncs at least every few weeks. It goes through Garmin's **unofficial** API ([garminconnect-js](https://github.com/DynamicsNinja/garminconnect-js), pinned in `package.json`): when Garmin changes something, the sync pauses with a note in the settings, and everything else keeps working.

- **When:** every 3 hours (the first a minute after the start) and on "Jetzt abgleichen". It asks for the days since the last good sync, at least the last 3, at most 30 (after connecting: the last 30). About 7 + 2 × days requests.
- **Activities** become sessions (`source: garmin`, each once by its `garmin_id`; one you deleted stays deleted), in your sports: running → Laufen, cycling → Radfahren, strength → Gym, … (`server/garmin-sync.js`); a type Puls doesn't know becomes a sport of its own. Duration, distance, heart rate and kcal come from Garmin; add effort, a note or sets yourself. Logged it by hand as well? The session page offers to **merge** the two: Garmin's numbers, your effort, note and sets.
- **Each day** (`days`, read only on the devices): steps, active and resting kcal, sleep and its score, HRV, resting heart rate, Body Battery, stress, and when the watch last synced. Heute shows last night's sleep, Body Battery, HRV, resting heart rate and the steps so far. Garmin's raw answers stay on the server, so new fields can be read later without asking again.
- **Weight:** Garmin's weigh-ins fill the days you didn't weigh yourself; yours win.
- **The target follows what you burn:** a full day's resting kcal (the median of the 7 days before: today's only grows during the day) plus today's active kcal so far, plus your goal's offset. It grows as you move; the day card says so ("Ruhe 2007 + aktiv 473 · Garmin-Stand 14:05"). Without Garmin (or with fewer than 3 of those days) the base from the settings counts. Start's card uses the same.

The settings show who's connected, the last sync and what it brought, or why it paused ("bitte neu anmelden" when Garmin wants a new login, then the form is back). "Trennen" forgets the login; what came stays. `node try.mjs puls --sample` has no Garmin (your real activities don't belong among the made-up ones); its sample data has Garmin days and sessions of its own.

## Start

[Start](../start/), the home page for all the apps, has a Puls card that also writes, and finds things in Puls with its search, server to server with `LINK_TOKEN` (Start's `PULS_LINK_TOKEN`; without it these routes aren't there). Both apps join the shared Docker network, see [deploy/](../../deploy/README.md#apps-that-talk-to-each-other). The routes are in `server/link.js`:

| Route | |
|---|---|
| `GET /api/link/today` | The card: today's kcal and protein against the target, the quality, how many meals wait for an estimate, the usual meals for this time of day, this week's training and today's sessions, the habits (done today, days in a row), the last weight and whether a weigh-in is due (more than 7 days) |
| `POST /api/link/meal` `{ text }` | Logs a meal now. One you had before gets the library's numbers; a new one is sent to Claude, and the answer waits up to 8 seconds for it (later, it's written when it comes; if it fails, Puls asks again when it's next opened) |
| `POST /api/link/habit` `{ habit_id, done }` | Ticks a habit for today, or unticks it |
| `POST /api/link/weight` `{ value }` | Today's weight in kg; a second one the same day replaces the first |
| `GET /api/link/search?q=` | Start's search across the apps (2 to 100 characters; case, accents and umlauts don't count, `server/search.js`): your sports by name, your foods by name or brand, the meals you logged (each text once, the latest), and sessions whose note or gym exercises have the words. `{ hits: [{ id, title, detail, path, kind: 'sport' \| 'food' \| 'meal' \| 'session' }], more }`, at most 6, names before notes; the detail is kcal, a date or minutes. A session's note itself stays here |

Each POST answers with the card again. Writes go through the same checks as a device's sync, and the devices get them with their next sync. The day's numbers come from the same functions as the pages (`web/src/lib/`, copied into the image by the Dockerfile).

## How it's built

Like To-do: the device keeps everything (IndexedDB) and syncs through the kit (`POST /api/sync`, `kit/web/offline.js`, `kit/server/sync.js`). These are the kinds that sync:

| Kind | What |
|---|---|
| `meal` | date, time, slot, text, kcal, protein, fat, sat_fat, carbs, sugar, fiber, salt (grams), quality, quality_note, items (its parts, with the same values and a quality), estimate (`pending` / `done` / `failed` / `manual` / `foods`) |
| `food` | your foods: name, brand, quality, basis (`portion` / `100`), unit (`g` / `ml`), portion_name, portion_amount, kcal, protein, fat, sat_fat, carbs, sugar, fiber, salt |
| `sport` | your sports (name, emoji), made as you go |
| `session` | a training session: sport, date, minutes, effort 1–5, note, gym sets, Garmin activity id |
| `measurement` | one value per day and kind: weight (kg), waist, hip, chest, arm, thigh (cm), body_fat (%) |
| `habit`, `tick` | your habits, and a tick per day done |

The estimate is a plain change: the device asks `POST /api/estimate` (`server/estimate.js`) and writes the answer into the meal. The target lives in the server's settings (`GET`/`PATCH /api/settings`).

Phones and computers: on a computer a meal opens beside the day.

## Running it

```sh
npm install
cp .env.example .env      # set ADMIN_PASSWORD (and ANTHROPIC_API_KEY for estimates)
npm run dev               # API on :3075
npm run dev:web           # Vite on :5175 with hot reload
npm test
```

Or from the top of the repository: `node try.mjs puls`, or `node try.mjs puls --sample` with sample data (`scripts/sample.js`: eight weeks of training, two weeks of meals, weights and habits). Docker: `docker compose up -d --build` (port 3075 on 127.0.0.1, data in the volume `puls-data`). nginx: `deploy/fitness.fdahle.de.conf`. Behind Authelia it is in the two-factor group like To-do and Notizbuch (`deploy/authelia.yml`).

| Setting | |
|---|---|
| `ADMIN_USER`, `ADMIN_PASSWORD` | Your own account (or `AUTH_PROXY_SECRET` / `AUTH_PROXY_USERS` behind Authelia, see the kit) |
| `ANTHROPIC_API_KEY`, `AI_MODEL` | Meal estimates; without a key you enter numbers yourself |
| `TRASH_DAYS` | Deleted entries can be brought back for this many days (default 7) |
| `GARMIN_SECRET` | The key Garmin's login is kept encrypted with (`openssl rand -hex 32`). Without it, no Garmin. A new one means logging in to Garmin again |
| `LINK_TOKEN` | The token Start asks with (its `PULS_LINK_TOKEN`); without it, no Puls card on Start |
| `TZ` | When a day starts and ends (default Europe/Berlin) |
