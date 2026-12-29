# Deployment Guide — gmas list (Happy)

> Quick Scan, 2026-06-21; corrected 2026-12-26 (ADR-123). Authoritative detail: `ADR.md` (ADR-031/032/034) and [`deploy-scraper-runbook.md`](./deploy-scraper-runbook.md) (parked self-host path).

## Current production topology

- **One Render web service** (`gmaslist`, runtime `node`, paid **Starter** plan, always on, ADR-101) serves both the React build and the Express API from a single origin.
- **Domain:** `gmaslist.com` (apex `216.24.57.1` + `www` CNAME), TLS via Google Trust Services. App also at `gma-zr94.onrender.com`.
- **Data refresh is external:** a GitHub Actions hourly cron runs the scrape pipeline and pushes to `POST /api/ingest`. Render is **read-only** over `data.json` (ADR-034 Goal C).
- **Prices** come from daily tasks on Erik's PC, which push `server/data/derived/` to `master` (ADR-077).
- The Python scraper is **not** a deployed service — it is booted inside the Actions job and by the daily Dutchie task.

## Render configuration (`render.yaml`)

```yaml
services:
  - type: web
    name: gmaslist
    runtime: node
    plan: free
    buildCommand: npm install --include=dev && npm run build
    startCommand: npm start
    autoDeploy: true
    envVars:
      - { key: NODE_ENV, value: production }
      - { key: NODE_VERSION, value: "22" }
```

> The blueprint exists, but the live service is **manual** (created in dashboard) and ignores `render.yaml`; that is why the file still says `plan: free`. The build fix (`--include=dev`) that makes the build pass lives in **root `package.json`**, not render.yaml (ADR-031/032). Auto-deploy fires via a deploy-hook webhook on push to `master`.

### Render env vars (dashboard, not committed)

| Var | Value / source |
|---|---|
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `22` |
| `EIA_API_KEY` | EIA petroleum API key (gas refresh) |
| `INGEST_SECRET` | shared secret; must match the GitHub Actions secret |

## Deploy flow

1. Merge to `master`.
2. Deploy-hook webhook triggers a Render build: `npm install --include=dev && npm run build` → `npm start`.
3. `npm start` runs `node server/dist/server/index.js`, which serves `client/dist` statically + the API.

> **Ephemeral filesystem:** Render's disk is not persistent. `data.json` resets to the committed seed on every redeploy. The hourly job commits a fresh seed after each run (ADR-047) and also runs after every push to `master`, so the gap after a deploy is a few minutes.

## Data-refresh pipeline (`.github/workflows/scrape-ingest.yml`)

- **Schedule:** `0 * * * *` (hourly UTC) + every push to `master` (except the seed commit) + manual `workflow_dispatch`.
- **`prepare` job:** runs `npx tsx scripts/printStores.ts` → emits the store matrix from the scraper registry.
- **`scrape` job (matrix, one per store, `fail-fast: false`):**
  - Dutchie stores: set up Python 3.13, `pip install -r requirements.txt`, `playwright install --with-deps chromium`, boot Uvicorn on `127.0.0.1:8000`, poll `/health`.
  - `remedy-tulalip`: skips Python (Axios+Cheerio in-process).
  - Runs `npx tsx scripts/ingestRun.ts --store "<store>"` with `INGEST_URL=https://gmaslist.com/api/ingest`, `INGEST_SECRET=${{ secrets.INGEST_SECRET }}`, `SCRAPER_URL=http://127.0.0.1:8000/scrape`.
- **`commit-back` job:** writes the fresh deals to `server/data/data.json` on `master` (ADR-047).
- **Alerting:** the `alert-gate` job turns the run red when no store is fresh, a store stays stale for more than 6 hours, or the prices are old. One failed store does not. GitHub should then email the repo owner, but no such email arrived after July 11, 2026, so do not rely on it alone.
- **Second alarm (ADR-122):** `/status/deals` and `/status/prices` answer 503 when the data is old, for an outside monitor.

`version-check.yml` tries newer versions once a month and changes nothing on the site.

`tell-search-engines.yml` tells Bing once a day which pages changed (ADR-146). What it sent and Bing's answer are in `.github/indexnow.json`. To send by hand, start it under Actions; an address goes at most once a day.

## Verify a deploy

```bash
curl -s https://gmaslist.com/api/data | jq '.meta'
curl -s https://gmaslist.com/api/data | jq '.dispensaries[] | {name, stale}'
# after a redeploy, kick a refresh:
gh workflow run scrape-ingest.yml
```

## Rollback

- **App:** redeploy a previous commit on Render (or revert the merge on `master`).
- **Ingest:** unset `INGEST_SECRET` on Render → `/api/ingest` returns 503 (fail closed); the app keeps serving last-known/seed `data.json`.
- **Scraper:** unset/blank `SCRAPER_URL` → `scraperClient` falls back to localhost, the POST fails, Dutchie stores serve as `stale`.

## Parked alternative (do NOT build unless budget approved)

Hosting the Python scraper as an always-on Render **private Docker service** (~$14/mo) is documented in [`deploy-scraper-runbook.md`](./deploy-scraper-runbook.md) / ADR-033. The push-ingest design (ADR-034) **superseded** this; the GitHub Actions cron is the current, free path.
