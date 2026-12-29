#Requires -Version 5.1
<#
.SYNOPSIS
  Copies the price history (products.db) into a folder of Erik's Google Drive after each daily price
  run (ADR-147). No AI, no network: Google Drive for desktop sends the folder to Drive by itself.

.DESCRIPTION
  derive-facts-local.ps1 starts this hidden as one of its first steps, like task-alert.ps1. It waits for
  that run to end and then runs server/scripts/copyPricesRun.ts, which makes the copy, checks it and
  removes its own older copies. It is a process of its own, so it can neither stop nor fail the price run.
  How it went stands in ~\GmaS-data\price-copy\state.json; task-alert.ps1 shows a failure from there.

.NOTES
  What is there now, changing nothing:  powershell -NoProfile -File scripts\copy-prices-local.ps1 -Look
  See docs/products-local-sqlite-ingest.md.
#>
[CmdletBinding()]
param(
    [string]$WorktreePath = (Join-Path $HOME 'Dev\Happy-ingest'),
    [string]$DbPath = (Join-Path $HOME 'GmaS-data\products.db'),
    [string]$CopyFolder = 'G:\My Drive\Gmas List price history',
    # Its log and state, and room for the copy while it is being made.
    [string]$StateDir = (Join-Path $HOME 'GmaS-data\price-copy'),
    # Wait for this process (the price run) to end first.
    [int]$WaitForPid = 0,
    # Only say what is there.
    [switch]$Look
)

$ErrorActionPreference = 'Stop'

# Shows a window if this or a task failed (ADR-122). It must never stop the run itself.
try {
    Start-Process powershell.exe -WindowStyle Hidden -ArgumentList (
        '-NoProfile -ExecutionPolicy Bypass -File "{0}" -WaitForPid {1}' -f (Join-Path $PSScriptRoot 'task-alert.ps1'), $PID)
} catch { }

$serverDir = Join-Path $WorktreePath 'server'
$logFile   = Join-Path $StateDir ('copy-{0}.log' -f (Get-Date -Format 'yyyyMM'))
$stateFile = Join-Path $StateDir 'state.json'
$state     = [ordered]@{ startedAt = (Get-Date -Format 's'); endedAt = $null; problem = $null }

function Write-Log([string]$msg) {
    $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
    Write-Host $line
    Add-Content -Path $logFile -Value $line -Encoding utf8
}
function Save-State { if (-not $Look) { Set-Content -Path $stateFile -Value ($state | ConvertTo-Json) -Encoding utf8 } }

if (-not (Test-Path $StateDir)) { New-Item -ItemType Directory -Path $StateDir -Force | Out-Null }
$mutex = New-Object System.Threading.Mutex($false, 'Local\GmaSPriceCopy')
$mine = $false
try { $mine = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $mine = $true }
if (-not $mine) { Write-Log 'another copy is being made -- skipping'; exit 0 }

$failed = $false
try {
    Save-State
    if ($WaitForPid -gt 0) { Wait-Process -Id $WaitForPid -Timeout 7200 -ErrorAction SilentlyContinue }
    Write-Log "=== price history copy start (db: $DbPath, to: $CopyFolder) ==="
    Push-Location $serverDir
    try {
        $what = @('--work', (Join-Path $StateDir 'work'))
        if ($Look) { $what += '--look' }
        # PS 5.1 turns what a program writes to its error stream into a stop, so that is relaxed here.
        $ErrorActionPreference = 'Continue'
        $lines = @(& npx tsx scripts/copyPricesRun.ts --db $DbPath --to $CopyFolder @what 2>&1 | ForEach-Object { "$_" })
        $code = $LASTEXITCODE
        $ErrorActionPreference = 'Stop'
    } finally { Pop-Location }
    foreach ($l in $lines) { Write-Log $l }
    if ($code -ne 0) {
        $failed = $true
        $line = $lines | Where-Object { $_ -match '^ERROR: ' } | Select-Object -Last 1
        $state.problem = if ($line) { $line -replace '^ERROR: ', '' } else { "the copy script stopped with code $code" }
    }
}
catch {
    $state.problem = $_.Exception.Message
    Write-Log "ERROR: $($_.Exception.Message)"
    exit 1
}
finally {
    $state.endedAt = Get-Date -Format 's'
    Save-State
    Write-Log '=== price history copy end ==='
    $mutex.ReleaseMutex()
}
if ($failed) { exit 1 }
