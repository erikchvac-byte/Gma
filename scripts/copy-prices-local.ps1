#Requires -Version 5.1
<#
.SYNOPSIS
  After each daily price run: adds the deals, the gas price and the state's sales to the price history
  (products.db, ADR-148), then copies it into a folder of Erik's Google Drive (ADR-147). No AI. Google
  Drive for desktop sends the folder to Drive by itself.

.DESCRIPTION
  derive-facts-local.ps1 starts this hidden as one of its first steps, like task-alert.ps1. It waits for
  that run to end. Then server/scripts/keepHistoryRun.ts adds what there is to add, and whether that went
  well or not, server/scripts/copyPricesRun.ts makes the copy, checks it and removes its own older
  copies. It is a process of its own, so it can neither stop nor fail the price run.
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

# Runs one of the server's scripts, logs what it says and keeps its reason when it failed.
function Invoke-Script([string]$Script, [string[]]$More) {
    # PS 5.1 turns what a program writes to its error stream into a stop, so that is relaxed here.
    $ErrorActionPreference = 'Continue'
    $lines = @(& npx tsx $Script --db $DbPath @More 2>&1 | ForEach-Object { "$_" })
    $code = $LASTEXITCODE
    foreach ($l in $lines) { Write-Log $l }
    if ($code -eq 0) { return }
    $why = @($lines | Where-Object { $_ -match '^ERROR: ' } | ForEach-Object { $_ -replace '^ERROR: ', '' })
    if (-not $why) { $why = @("$Script stopped with code $code") }
    $script:problems += $why
}

$problems = @()
try {
    Save-State
    if ($WaitForPid -gt 0) { Wait-Process -Id $WaitForPid -Timeout 7200 -ErrorAction SilentlyContinue }
    Write-Log "=== price history copy start (db: $DbPath, to: $CopyFolder) ==="
    Push-Location $serverDir
    try {
        if ($Look) {
            Invoke-Script 'scripts/copyPricesRun.ts' @('--to', $CopyFolder, '--look')
        } else {
            Invoke-Script 'scripts/keepHistoryRun.ts' @('--repo', $WorktreePath)
            Invoke-Script 'scripts/copyPricesRun.ts' @('--to', $CopyFolder, '--work', (Join-Path $StateDir 'work'))
        }
    } finally { Pop-Location }
    if ($problems) { $state.problem = $problems -join ' / ' }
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
if ($problems) { exit 1 }
