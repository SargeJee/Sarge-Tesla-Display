# Sarge Tesla Pro — Web Edition (car-screen companion)

The Tesla MCU2 (2017 Model X/S) cannot install Android APKs. This folder is the
**web edition** that runs in the Tesla's built-in browser from GitHub Pages, with
a **two-way relay** through your own Supabase project:

```
   phone (Sarge Tesla Pro 2.89.0+, Bluetooth CAN adapter)
        │  pushes telemetry every 2.5 s   (telemetry_live)
        │  polls + runs safe app commands (app_commands)
        ▼
   YOUR Supabase project (owner-only rows, RLS auth.uid() = user_id)
        ▲
        │  HTTPS (publishable key + your forum sign-in)
   Tesla browser / phone / PC  →  GitHub Pages: this web app
```

| Feature | Web edition | Notes |
|---|---|---|
| Live battery dashboard (SOC, range, voltage, current, power, temps, 12 V, SOH, bricks, odometer, charge) | ✔ | Needs phone app **2.88.0+** with *Share live to web* ON, phone in the car, app open |
| **DATA tab** — every parameter the phone app has decoded, grouped like the phone's tabs (All / Eff / Temps / BMS / Diag / Perf / HVAC / Battery / Charging / Trip), with search and per-cell-group voltage bars | ✔ | Needs phone app **2.89.0+** and the `extra jsonb` column (re-run `sql/telemetry_relay.sql`, it only adds the column if missing) |
| Phone controls: CSV / raw log / CAN dump start-stop, new/reset trip, OBD link start-stop, app status, ping | ✔ | Safe in-app actions only; nothing is ever written to the car |
| DTC lookup | ✔ | Offline search of the bundled 8,265-alert Tesla dataset (`data/tesla_dtc_alerts.json`) |
| Forum (same database as the phone app) | ✔ | Read categories/threads/replies, post threads/replies, like; sign-in required |
| News | ✔ | Snapshot in `data/news.json` (refresh with `tools/refresh_news.py`) |
| Service manual links | ✔ | Opens in the Tesla browser |

It mirrors the phone's **data** (every decoded parameter and cell-group voltage)
and its safe in-app controls, but it **cannot** mirror the Android UI itself,
read the Bluetooth adapter directly, or work while driving. Phone-only settings
(adapter pairing, recording folders, app updates) stay on the phone. The Tesla
browser is for parked use.

## Files

```
web/
  index.html app.css app.js      the whole app (plain ES2017 JS, no build step, no libraries)
  data/tesla_dtc_alerts.json     bundled Tesla alert list (from the phone app)
  data/news.json                 YouTube news snapshot (tools/refresh_news.py)
  sql/telemetry_relay.sql        Supabase SQL: telemetry_live + app_commands + RLS
  tools/refresh_news.py          rebuilds data/news.json (no API key needed)
  .nojekyll                      tells GitHub Pages to serve files as-is
```

The phone app is **2.89.0-PRO (versionCode 113)** as of this release; its
**CAR SCREEN (WEB) → Share live to web** option (off by default) drives the
relay, and the snapshot now carries an `extra` JSON object with every decoded
metric (`metrics`) plus the cell-group voltages (`bricks`).

## 1. Publish on GitHub Pages

Upload the **contents of this `web/` folder** to your GitHub Pages repo (for
example to the repo root, or into `docs/` and set *Settings → Pages → Branch →
/docs*). `index.html` must sit at the published root. Wait for the Pages build,
then open `https://<your-user>.github.io/<repo>/` on a PC or phone first.

In the Tesla: while parked, open the same URL in the browser and leave the tab
open. GitHub Pages is HTTPS, which the Tesla browser requires.

## 2. Set up Supabase (free tier is enough)

Only needed for LIVE, phone controls and FORUM (DTC lookup / MORE work without it).

1. Create a free project at supabase.com (or reuse an existing one).
2. **SQL Editor** → run `forum_schema.sql` (from the app source folder) once —
   this creates accounts/profiles/categories/threads/posts/likes and their RLS.
3. **SQL Editor** → run `sql/telemetry_relay.sql` (from this folder) once — this
   creates `telemetry_live` and `app_commands` with owner-only RLS. If you ran
   an older copy before app 2.89.0, run it again: it safely adds the `extra
   jsonb` column used by the DATA tab.
4. **Settings → API Keys** → copy the **Project URL** (`https://….supabase.co`)
   and the **publishable key** (`sb_publishable_…`). Never put the `secret` /
   `service_role` key in the app or the web page.

The publishable key is safe to keep in the page / app (it is designed to be
public); Row Level Security keeps every telemetry row and command private to
the signed-in account.

## 3. Set up the phone app (2.89.0+)

1. Install `SargeTeslaPro-2.89.0-PRO-Release.apk` (over the old version).
2. **F** (Forum) → **SERVER** → paste the Supabase URL + publishable key → SAVE.
3. Create an account or sign in on the forum. (The relay reuses this sign-in.)
4. **Options → CAR SCREEN (WEB) → Share live to web**. The detail line shows the
   status: `OFF` → `LIVE 17:42:10` (or an error such as `SIGN IN TO FORUM FIRST`
   / `RUN telemetry_relay.sql IN SUPABASE`).
5. Leave the app open with the OBD adapter linked. The relay pushes every 2.5 s
   and checks for remote commands at the same time.

Nothing is uploaded while the toggle is OFF — the relay is strictly opt-in.

## 4. Sign in on the Tesla page

Open the Pages URL → **LIVE** tab → enter the same **Project URL**, **publishable
key**, **forum email** and **password** → **SAVE + SIGN IN**. The session is
kept in the browser's local storage and refreshed automatically.

The header pill shows **LIVE** when the phone is sharing fresh CAN data. The
LIVE tab also shows "updated N s ago", and turns amber/red if the adapter or
the phone app stops.

## Phone controls (two-way relay)

Buttons on the LIVE tab insert a row into `app_commands`; the phone app picks it
up within ~3 s, runs it, and writes `done`/`error` + a result line the page shows.

| Button | Phone app action |
|---|---|
| CSV REC ON / OFF | start / stop CSV telemetry recording |
| RAW LOG ON / OFF | start / stop raw console log recording |
| CAN DUMP ON / OFF | start / stop raw CAN frame dump recording |
| NEW TRIP / RESET TRIP | start a fresh trip / clear trip totals |
| START LINK / STOP LINK | start / stop the Bluetooth OBD link |
| APP STATUS | returns link state, SOC, recording flags, trip km |
| PING | returns `PONG` |

The phone app only accepts that fixed list (see `MainViewModel.runRelayCommand`).
Unknown actions are answered with `UNKNOWN COMMAND …`. Commands only touch app
features — the app never writes to the car.

## Refreshing the news snapshot

`data/news.json` is static, so it never needs a backend. Refresh it any time:

```
python tools/refresh_news.py          # in the web folder (or anywhere)
```

Optionally schedule that on your PC, or commit the output after running it.

## Troubleshooting

| Message | Meaning |
|---|---|
| `WAITING FOR PHONE` | No `telemetry_live` row yet. Phone app open, signed in, Share live to web ON. |
| `PHONE APP NOT SHARING` | Last row is older than 15 s. Phone app closed, asleep, or has no internet. |
| `PHONE ONLINE · ADAPTER OFFLINE` | Relay works, but the Bluetooth OBD link is down — use START LINK. |
| `RUN telemetry_relay.sql IN SUPABASE` | Step 2.3 was not run in this Supabase project. |
| `SIGN IN TO FORUM FIRST` (phone options) | Sign in to the forum on the phone once. |
| `Session expired — sign in again` | Refresh token was revoked; sign in again on the LIVE tab. |

Notes for the MCU2 browser: the page is plain ES2017 (no modules, no optional
chaining, no `flex gap`), all assets are local, no CDN is used, and the largest
fetch is the 4.3 MB DTC JSON loaded on first DTC-tab use. GitHub Pages gzips it
to roughly 600 KB on the wire.
