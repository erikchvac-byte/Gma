# Products → local SQLite ingest (ADR-077 Phase 1)

The raw longitudinal product dataset no longer lives in git. It lives in a **local SQLite DB on
the home machine** (`products.db`), and only small **derived facts** (`server/data/derived/*.json`)
are committed and served by Render.

**Load-bearing rule:** Render only ever reads the committed derived JSON. It never opens
`products.db`. If the home machine is off, the site keeps serving the last-pushed facts — only
fresh accrual/derivation pauses.

## Canonical paths

- **DB (the durable store):** `PRODUCTS_DB_PATH`, default `~/GmaS-data/products.db`. Kept OUTSIDE
  any git worktree so a `git reset --hard` in an ingest worktree can never touch it. Copies go to
  Erik's Google Drive every day (see "Copies in Google Drive"). The raw JSON and the first DB of July
  2026 are under `~/GmaS-data/backups/`.
- **Ingest worktrees** (dedicated, hard-reset to `origin/master` each run — never your main checkout):
  - `~/Dev/Happy-dutchie-ingest` — Dutchie feeder
  - `~/Dev/Happy-weedmaps-ingest` — Weedmaps feeder (existing, from ADR-064)
  - `~/Dev/Happy-ingest` — derivation runner

## One-time setup

1. Create the data dir and worktrees:
   ```powershell
   New-Item -ItemType Directory -Force "$HOME\GmaS-data" | Out-Null
   git -C "$HOME\Dev\Happy" worktree add "$HOME\Dev\Happy-ingest" master
   git -C "$HOME\Dev\Happy" worktree add "$HOME\Dev\Happy-dutchie-ingest" master
   # (Happy-weedmaps-ingest already exists from setup-weedmaps-task.ps1)
   ```
2. Seed the DB from the last raw file (idempotent, re-runnable):
   ```powershell
   cd "$HOME\Dev\Happy\server"
   npx tsx scripts/importProductsToSqlite.ts --source data\products.json --db "$HOME\GmaS-data\products.db"
   ```
   (If `products.json` is already gone from your checkout, import from the backup under
   `~/GmaS-data/backups/`.) The importer asserts record + observation counts match the source exactly.
3. Dutchie prereqs (one-time): the scraper's own Python environment, next to the DB. It is kept
   apart from the machine's shared Python, where another program's install can remove or change
   these packages (ADR-120). Re-run the last two lines when `requirements.txt` changes:
   ```powershell
   & "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" -m venv "$HOME\GmaS-data\scraper-venv"
   & "$HOME\GmaS-data\scraper-venv\Scripts\python.exe" -m pip install -r "$HOME\Dev\Happy-dutchie-ingest\scraper-svc\requirements.txt"
   & "$HOME\GmaS-data\scraper-venv\Scripts\python.exe" -m playwright install chromium
   ```

## Daily flow (run in this order)

```powershell
pwsh -NoProfile -File scripts/scrape-dutchie-local.ps1     # Dutchie menu → products.db
pwsh -NoProfile -File scripts/scrape-weedmaps-local.ps1    # Weedmaps menu → products.db (residential IP)
pwsh -NoProfile -File scripts/derive-facts-local.ps1       # products.db → derived/*.json → commit+push master
```

Each script is single-instance-locked, logs under its worktree's `.<name>-ingest/`, and is
fail-soft (a partial scrape still persists what it captured; a push race retries once then skips
and re-accrues next run). Only `derive-facts-local.ps1` commits — the two feeders write to the DB
and commit nothing. The commit is `[skip ci]`, so Render redeploys the fresh facts without
re-triggering Actions.

## Scheduling (run each setup script once from the main checkout)

> The Weedmaps task is switched off since 2026-12-28 (ADR-135). Running its setup script again would
> switch it back on, so leave that line out.

The three daily runs are registered as Windows Scheduled Tasks by three idempotent setup scripts
(each mirrors the others: dedicated worktree → `npm install` → `Register-ScheduledTask -Force`).
Run each **once**; re-running is safe. They are staggered so derive reads a freshly-accrued DB:

```powershell
pwsh -NoProfile -File scripts/setup-dutchie-task.ps1     # 'GmaS Dutchie Ingest'  daily 10:00
pwsh -NoProfile -File scripts/setup-weedmaps-task.ps1    # 'GmaS Weedmaps Ingest' daily 03:30
pwsh -NoProfile -File scripts/setup-derive-task.ps1      # 'GmaS Derive Facts'    daily 11:00
```

Dutchie is collected at 10:00 AM, in opening hours, because four stores switch their store-wide sale
off at night (ADR-128). Dutchie and Derive keep these times all year. The Weedmaps task does not follow
the change to winter time, so in winter it ran at 2:30 AM. All of them run only while Erik is signed in
to Windows.

Weedmaps has refused every request from Q since about 2026-08-01 (HTTP 406
for all 11 stores). We do not work around it (ADR-121).
The task ran every night and added nothing until Erik switched it off on 2026-12-28 (ADR-135).

`-StartWhenAvailable` means a run missed while the PC was off simply runs at next wake. Verify the whole set
with `Get-ScheduledTask | ? TaskName -match 'GmaS'`. **If Dutchie accrual ever silently stalls, the
first thing to check is that `GmaS Dutchie Ingest` exists and is `Ready`** — a missing task (not a
broken scraper) was the root cause of the 2026-07 outage.

## Copies in Google Drive

`derive-facts-local.ps1` starts `scripts/copy-prices-local.ps1` hidden. Once the price run has ended it
copies `products.db` to `G:\My Drive\Gmas List price history` (ADR-147): checked, packed, with the last
7 days and the newest copy of every month kept. An empty, damaged or shrunken file is never copied, and
then nothing is removed either. `copies.json` in that folder says what each copy holds. Log and state are
in `~/GmaS-data/price-copy/`.

If the price file is ever made smaller on purpose, the script refuses until `copies.json` is moved out of
the folder; it then starts a new list and leaves the old copies alone.

### Getting the prices back

Unpack a copy to a new file. This checks it, says what is in it, and never writes over a file:

```powershell
cd "$HOME\Dev\Happy\server"
npx tsx scripts/copyPricesRun.ts --restore "G:\My Drive\Gmas List price history\<copy>.db.gz" --as "$HOME\GmaS-data\restored.db"
```

Then, while no GmaS task is running, move `products.db` (with `products.db-wal` and `products.db-shm`, if
there) aside and give `restored.db` its name. The next runs go on from there.

## When a run fails

Each runner starts `scripts/task-alert.ps1` hidden. After the run has ended it reads the last result
of every "GmaS" scheduled task from Windows and opens a window if one failed or stopped running
(ADR-122). The window stays until OK is pressed. To see what it would say, without a window:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/task-alert.ps1 -List
```

A new runner must start it the same way, before its first `exit` (guarded by `taskAlert.test.ts`).
Weedmaps refusing every request is the one failure that gets no warning of its own (ADR-121). Its task is
switched off since 2026-12-28, and the window skips disabled tasks.

If Q is off, or none of the tasks run any more, no window can open. Then `/status/prices` on the
live site turns to an error after three days, and the outside monitor on it sends an email.

## Verifying

- `~/GmaS-data/products.db` grows over time; the feeders' `.<name>-ingest/last-success.txt` heartbeats update.
- After a derive run, `https://gmaslist.com/api/value/disparities` reflects the new numbers within a
  few minutes of the deploy.

## Notes / open items

- **Phase-2 checkpoint:** before "one machine owns all raw data," resolve the
  `caravan-cannabis-burlington` suspected silent-extraction failure (empty menu vs. broken parser) —
  moving fully local without fixing it would bake a silent hole into the raw asset.
- ~~Backup of `products.db`~~ Done since 2026-12-28: a daily copy in Erik's Google Drive (ADR-147).
