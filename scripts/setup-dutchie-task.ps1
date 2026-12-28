#Requires -Version 5.1
<#
.SYNOPSIS
  One-time setup for the daily LOCAL Dutchie product-price accrual (ADR-077 Phase 1).

.DESCRIPTION
  Idempotent. Run once from your main Happy checkout. It:
    1. Creates a DEDICATED git worktree pinned to master (default ~\Dev\Happy-dutchie-ingest)
       so the scrape never touches your working checkout / current branch.
    2. Installs server deps in that worktree (once) so `npx tsx` resolves locally.
    3. Registers a daily Windows Scheduled Task that runs scrape-dutchie-local.ps1 against the
       worktree. -StartWhenAvailable means a missed run (PC off) simply runs at next wake.

  The task runs as the current user when logged on (no stored credentials / prompts). Re-running
  this script is safe: an existing worktree / node_modules is left as-is and the task is replaced.

  This is the piece the runbook (docs/products-local-sqlite-ingest.md, "Schedule the three")
  originally left as a manual TODO -- without it the Dutchie feeder only ran when hand-invoked, so
  accrual silently stalled once nobody ran it by hand (the 2026-07 outage). It runs in
  opening hours, because some stores switch their store-wide sale off at night (ADR-128), and an hour
  BEFORE the derive runner (11:00) so derivation sees the fresh menu.

  PREREQ (one-time, separate -- see runbook step 3): the scraper's own Python environment at
  ~\GmaS-data\scraper-venv, with the vendored scraper-svc deps and Chromium (ADR-120).

.NOTES
  Verify after setup:  pwsh -NoProfile -File scripts/scrape-dutchie-local.ps1
  Remove the task:     Unregister-ScheduledTask -TaskName 'GmaS Dutchie Ingest' -Confirm:$false
  Remove the worktree: git worktree remove ..\Happy-dutchie-ingest
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$WorktreePath = (Join-Path $HOME 'Dev\Happy-dutchie-ingest'),
    [string]$RepoPath,
    [string]$TaskName     = 'GmaS Dutchie Ingest',
    [string]$TaskTime     = '10:00'
)

$ErrorActionPreference = 'Stop'

# Resolve the repo root from the script's own location -- done HERE, not in the param default,
# because $PSScriptRoot is not reliably populated during param binding in Windows PowerShell 5.1
# (which left $RepoPath empty -> Join-Path error).
if (-not $RepoPath) {
    $scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
    $RepoPath  = (Resolve-Path (Join-Path $scriptDir '..')).Path
}

$WorktreePath = $WorktreePath.TrimEnd('\', '/')

Write-Host "Repo:     $RepoPath"
Write-Host "Worktree: $WorktreePath"

# --- 1. dedicated worktree, DETACHED at origin/master (idempotent) ---
# Detached (not a `master` branch checkout) so the main Happy checkout can still `git checkout
# master` -- git forbids the same branch in two worktrees. The runner hard-resets to origin/master
# each run, so a detached worktree is all it needs. `worktree prune` first clears stale metadata for
# a worktree whose directory was deleted by hand, so the existence check below doesn't skip a missing tree.
git -C $RepoPath worktree prune
$wtNorm   = ($WorktreePath -replace '\\', '/')
$wtList   = git -C $RepoPath worktree list --porcelain
$wtExists = $wtList | Where-Object { $_ -like 'worktree *' -and (($_ -replace '\\', '/') -ieq "worktree $wtNorm") }
if ($wtExists) {
    Write-Host 'Worktree already present -- skipping add'
} elseif ($PSCmdlet.ShouldProcess($WorktreePath, 'git worktree add --detach (origin/master)')) {
    if ((Test-Path $WorktreePath) -and (Get-ChildItem -Force $WorktreePath | Select-Object -First 1)) {
        throw "Path '$WorktreePath' exists and is non-empty but is not a registered worktree. Remove it (or run 'git -C `"$RepoPath`" worktree repair') and re-run."
    }
    git -C $RepoPath fetch origin
    if ($LASTEXITCODE -ne 0) { throw "git fetch failed (exit $LASTEXITCODE)" }
    git -C $RepoPath worktree add --detach $WorktreePath origin/master
    if ($LASTEXITCODE -ne 0) { throw "git worktree add failed (exit $LASTEXITCODE)" }
}

# --- 2. server deps in the worktree (idempotent -- npm install only if missing) ---
$serverDir   = Join-Path $WorktreePath 'server'
$nodeModules = Join-Path $serverDir 'node_modules'
if (Test-Path $nodeModules) {
    Write-Host 'server/node_modules present -- skipping npm install'
} elseif ($PSCmdlet.ShouldProcess($serverDir, 'npm install')) {
    Push-Location $serverDir
    try {
        npm install
        if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit $LASTEXITCODE)" }
    } finally { Pop-Location }
}

# --- 3. daily scheduled task (idempotent via -Force) ---
$runner = Join-Path $WorktreePath 'scripts\scrape-dutchie-local.ps1'
if ($PSCmdlet.ShouldProcess($TaskName, "register daily scheduled task at $TaskTime")) {
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' `
        -Argument ('-NoProfile -ExecutionPolicy Bypass -File "{0}" -WorktreePath "{1}"' -f $runner, $WorktreePath)
    $trigger  = New-ScheduledTaskTrigger -Daily -At $TaskTime
    # Without this the task keeps the UTC offset of the day it was set up and shifts by an hour when
    # the clocks change (ADR-128).
    $trigger.StartBoundary = ([datetime]$TaskTime).ToString('s')
    # 60-min ceiling: the full Dutchie roster via the stealth browser takes several minutes; give
    # comfortable headroom vs. the derive runner's tighter 30-min budget.
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 60)
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
        -Description 'ADR-077 Phase 1: daily local Dutchie product-price accrual into ~/GmaS-data/products.db (no commit; derive-facts publishes).' `
        -Force | Out-Null
    Write-Host "Registered scheduled task '$TaskName' (daily $TaskTime, StartWhenAvailable)"
}

Write-Host ''
Write-Host 'Setup complete.'
Write-Host ("Verify now:  pwsh -NoProfile -File `"{0}`" -WorktreePath `"{1}`"" -f $runner, $WorktreePath)
