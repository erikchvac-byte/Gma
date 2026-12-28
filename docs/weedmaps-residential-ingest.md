# Weedmaps residential-IP ingestion (AI-search Phase 3)

> **State on 2026-12-28: switched off (ADR-135).** Weedmaps has refused every request from Q since
> about 2026-08-01 (HTTP 406 for all 11 stores). We do not work around it (ADR-121). The Windows task
> is disabled, not deleted, and the code stays. No Weedmaps price is on any page. The rest of this page
> describes how the task works when it is on.

Nightly collection of Weedmaps product prices, run from a **residential IP** because Weedmaps refused
GitHub-Actions / datacenter IPs (confirmed 2026-06-29: 44/44 requests; the same fetch returned 200
from a home IP then). Prices go into the local `products.db`, not into git (ADR-077). See
[products-local-sqlite-ingest.md](./products-local-sqlite-ingest.md).

It runs `server/scripts/scrapeWeedmapsRun.ts`. The GitHub workflow for the same job
(`scrape-weedmaps.yml`, its schedule switched off) was removed in ADR-123.

## How it works

- **`scripts/setup-weedmaps-task.ps1`** (run once) creates a dedicated **git worktree** at
  `~\Dev\Happy-weedmaps-ingest` **detached at `origin/master`** (detached, not a `master` branch
  checkout, so your main `Happy` checkout can still `git checkout master`), installs server deps
  there, and registers a daily Windows Scheduled Task.
- **`scripts/scrape-weedmaps-local.ps1`** (the task target, also runnable by hand) **hard-resets the
  worktree to `origin/master`** (a guaranteed-clean base) → runs the scrape, which
  adds the prices to `products.db`. It commits and pushes nothing.

The worktree is isolated from your main `Happy` checkout, so the nightly job never collides with
whatever branch/edits you have in progress.

> **The task runs as you, only while you are logged on.** `-StartWhenAvailable` covers a PC that
> was off/asleep at the trigger (it runs at next wake), but if the machine is on with your account
> *logged off*, the run waits until you next log on. For a personal desktop that's normally fine;
> for true logged-off operation, re-register the task with stored credentials.

## One-time setup

From your main `Happy` checkout (must be on a residential network):

```powershell
pwsh -NoProfile -File scripts/setup-weedmaps-task.ps1
```

Options: `-WorktreePath <path>` (default `~\Dev\Happy-weedmaps-ingest`), `-TaskTime HH:mm`
(default `03:30`; in winter it runs at 2:30, because the tasks keep summer time), `-TaskName <name>` (default `GmaS Weedmaps Ingest`). Add `-WhatIf` to preview
the worktree/install/task actions without making changes. Safe to re-run (idempotent: it prunes
stale worktree metadata, skips an existing worktree / `node_modules`, and replaces the task).

> Prerequisites: Node + npm and Git on PATH (the runner re-checks this each run and aborts loudly
> into its log if missing — relevant because a Scheduled-Task token can have a leaner PATH).

## Verify

```powershell
# Run the scrape immediately (from a residential IP)
pwsh -NoProfile -File scripts/scrape-weedmaps-local.ps1

# Confirm the scheduled task exists
Get-ScheduledTask -TaskName 'GmaS Weedmaps Ingest'
```

Expected: per-store counts in the log. When every store is refused the run ends with exit 1. Logs, the run-lock, and a `last-success.txt`
heartbeat (touched whenever the scrape itself succeeds) live under
`..\Happy-weedmaps-ingest\.weedmaps-ingest\` and are never committed. **To spot a silent stall,
check that `last-success.txt` is recent** — a stale timestamp means the scrape has been failing
(e.g. the residential IP also started getting 406, or Node/git fell off PATH).

## Remove

```powershell
Unregister-ScheduledTask -TaskName 'GmaS Weedmaps Ingest' -Confirm:$false
git -C . worktree remove ..\Happy-weedmaps-ingest
```

## No GitHub Actions version

Weedmaps refused GitHub's machines (2026-06-29), so the workflow's schedule was off. It was removed in
ADR-123.
