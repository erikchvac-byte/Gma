#Requires -Version 5.1
<#
.SYNOPSIS
  Shows a window on this PC when a GmaS scheduled task failed or stopped running (ADR-122). Also when
  the monthly test finds that something the site runs on today no longer works (ADR-149), when Bing can
  no longer be told which pages changed (ADR-146), and when keeping or copying the price history failed
  (ADR-147). No network calls, no AI, commits nothing.

.DESCRIPTION
  Every *-local.ps1 runner starts this script hidden as its first step. It waits for that run to end,
  then asks Windows Task Scheduler for the last result of ALL tasks named "GmaS*". So it also sees
  runs that died before they could log anything, and one task can report another that never started.

  The window stays until it is closed, so a failure while nobody looks is still there later. Closing it,
  with OK or with the X, marks those runs as seen; the next failed run is shown again. While open it checks again every 5 minutes
  and closes by itself once nothing is wrong. Only one window is open at a time. If the PC restarts
  before it is closed, the next run shows it again.

  KNOWN CASE: Weedmaps refuses every request (HTTP 406, ADR-121), so its task fails every night it runs.
  Since 2026-12-28 that task is switched off (ADR-135), and disabled tasks are skipped.
  That is not shown on its own, only as a last line when something else is. If its log shows any
  other error, it is shown like every other failure.

.NOTES
  See what it would say, without a window:
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\task-alert.ps1 -List
#>
[CmdletBinding()]
param(
    # Wait for this process (the runner) to end before looking at the results.
    [int]$WaitForPid = 0,
    # Print the findings as JSON instead of showing a window. Marks nothing as seen.
    [switch]$List,
    [string]$StateDir = (Join-Path $HOME 'GmaS-data\task-alerts'),
    # For tests: a JSON file that stands in for Task Scheduler, the logs' home folder and the clock.
    [string]$FixturePath,
    # For tests: show the window fully transparent, press OK after this many milliseconds, and write
    # what was on it to shown.json in StateDir.
    [int]$TestCloseMs = 0,
    # For tests, with TestCloseMs: close the window the way its X does instead of pressing OK.
    [switch]$TestCloseByX
)

# A warning script must not die on a side problem (a missing log, a task without a trigger).
$ErrorActionPreference = 'Continue'

$fixture = if ($FixturePath) { Get-Content $FixturePath -Raw -Encoding utf8 | ConvertFrom-Json } else { $null }
$homeDir = if ($fixture) { $fixture.home } else { $HOME }
$seenFile = Join-Path $StateDir 'seen.txt'

# What each task is for, in the words the window uses, and where its log is. A GmaS task that is not
# listed here is still checked; it only gets no explanation.
$about = @{
    'GmaS Dutchie Ingest'      = @{ Does = 'Collects store prices. While it fails, prices on the site get old.'; Logs = 'Dev\Happy-dutchie-ingest\.dutchie-ingest\ingest-*.log' }
    'GmaS Weedmaps Ingest'     = @{ Does = 'Collects prices from Weedmaps.'; Logs = 'Dev\Happy-weedmaps-ingest\.weedmaps-ingest\ingest-*.log' }
    'GmaS Derive Facts'        = @{ Does = 'Calculates the price comparisons and sends them to the site.'; Logs = 'Dev\Happy-ingest\.derive-ingest\derive-*.log' }
    'GmaS Store Link Check'    = @{ Does = 'Checks that the links to the stores still work.'; Logs = 'Dev\Happy-linkcheck\.linkcheck\linkcheck-*.log' }
    'GmaS Reddit Monitor'      = @{ Does = 'Looks for Reddit posts the site can answer. The site itself does not need it.'; Logs = 'GmaS-data\reddit-runs\reddit-*.log' }
    'GmaS AI Citation Monitor' = @{ Does = 'Checks weekly whether AI search names the site. The site itself does not need it.'; Logs = 'GmaS-data\citation-runs\citation-*.log' }
}

function Get-Now { if ($fixture) { [datetime]$fixture.now } else { Get-Date } }

function Format-When([datetime]$t) {
    $t.ToString('MMMM d, h:mm tt', [Globalization.CultureInfo]::InvariantCulture)
}

function Get-GmasTasks {
    if ($fixture) {
        return @($fixture.tasks | ForEach-Object {
            [pscustomobject]@{ Name = $_.name; Disabled = [bool]$_.disabled; Weekly = [bool]$_.weekly; LastRun = [datetime]$_.lastRun; Result = [int64]$_.result }
        })
    }
    foreach ($t in Get-ScheduledTask -TaskName 'GmaS*') {
        $info = $t | Get-ScheduledTaskInfo
        [pscustomobject]@{
            Name     = $t.TaskName
            Disabled = ("$($t.State)" -eq 'Disabled')
            Weekly   = [bool]($t.Triggers | Where-Object { "$($_.CimClass.CimClassName)" -match 'Weekly' })
            LastRun  = if ($info.LastRunTime) { $info.LastRunTime } else { [datetime]'1999-11-30' }
            Result   = [int64]$info.LastTaskResult
        }
    }
}

# The lines of the newest log that belong to its last run.
function Get-LastRunLines($task) {
    $info = $about[$task.Name]
    if (-not $info) { return @() }
    $log = Get-ChildItem -Path (Join-Path $homeDir $info.Logs) -ErrorAction SilentlyContinue |
        Sort-Object Name | Select-Object -Last 1
    # A log older than the failed run says nothing about that run.
    if (-not $log -or $log.LastWriteTime -lt $task.LastRun.AddMinutes(-1)) { return @() }
    $lines = @(Get-Content $log.FullName -Encoding utf8)
    $start = 0
    for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '=== .* start') { $start = $i } }
    return @($lines | Select-Object -Skip $start)
}

# A refusal by a paid service says most ("invalid x-api-key", "exceeded your current quota"). Else the
# runner's own last ERROR/WARN/ALERT line, else the last line that speaks of an error at all.
function Get-Reason($lines) {
    $refused = @($lines | ForEach-Object {
        if ($_ -match '(\w+ API \d{3}): .*?"message":\s*"([^"]+)') { "$($Matches[1]): $($Matches[2])" }
    } | Select-Object -Unique)
    if ($refused) {
        $text = $refused -join ' / '
    } else {
        $line = $lines | Where-Object { $_ -cmatch 'ERROR|WARN|ALERT' } | Select-Object -Last 1
        if (-not $line) { $line = $lines | Where-Object { $_ -match '\b(error|failed|exception)\b' -and $_ -notmatch '\b0 (error|failed)' } | Select-Object -Last 1 }
        if (-not $line) { return '' }
        $text = ($line -replace '^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\s+', '') -replace '^(ERROR|WARN):\s*', ''
    }
    if ($text.Length -gt 300) { $text = $text.Substring(0, 300) + '...' }
    return $text
}

function Test-WeedmapsRefusal($task, $lines) {
    if ($task.Name -ne 'GmaS Weedmaps Ingest') { return $false }
    $errors = @($lines | Where-Object { $_ -match 'Error:' })
    return ($errors.Count -gt 0 -and @($errors | Where-Object { $_ -notmatch 'HTTP 406' }).Count -eq 0)
}

# The jobs on GitHub write their results into the repository: the monthly test of newer versions, and
# what Bing was told (ADR-146). Every nightly run fetches it, so they are read from there and not from
# a working folder, which can be older.
function Get-GitHubResult([string]$file, [string]$fixtureName) {
    if ($fixture) { return $fixture.$fixtureName }
    $repo = Split-Path -Parent $PSScriptRoot
    $json = (& git -C $repo show "origin/master:.github/$file" 2>$null) -join "`n"
    if ($LASTEXITCODE -ne 0 -or -not $json) { return $null }
    try { return ($json | ConvertFrom-Json) } catch { return $null }
}

# Everything there is to say now. Each item carries a Key, by which closing the window marks it seen.
function Get-Findings {
    $now = Get-Now
    $items = @()
    $quiet = @()
    $tasks = @(Get-GmasTasks)
    foreach ($task in $tasks) {
        if ($task.Disabled -or $task.Result -eq 267011) { continue }   # switched off, or never ran yet
        $does = if ($about[$task.Name]) { $about[$task.Name].Does } else { '' }

        $limit = if ($task.Weekly) { 9 } else { 2.25 }   # days; one missed night is not a stop
        if (($now - $task.LastRun).TotalDays -gt $limit) {
            $items += [pscustomobject]@{
                Kind = 'stopped'; Key = ('{0}|stopped|{1:yyyyMMdd}' -f $task.Name, $now)
                Title = "$($task.Name) has stopped running"
                Text = @($does, "Last run: $(Format-When $task.LastRun).")
            }
            continue
        }
        if ($task.Result -in 0, 267008, 267009) { continue }           # fine, ready, or running now

        $lines = Get-LastRunLines $task
        if (Test-WeedmapsRefusal $task $lines) {
            $quiet += 'Weedmaps still refuses to give its prices. That is known, so it gets no warning of its own.'
            continue
        }
        $reason = Get-Reason $lines
        $items += [pscustomobject]@{
            Kind = 'failed'; Key = ('{0}|{1:s}' -f $task.Name, $task.LastRun)
            Title = "$($task.Name) failed on $(Format-When $task.LastRun)"
            Text = @(
                $does
                $(if ($reason) { "Its log says: $reason" } else { "Its log gives no reason. Windows recorded result $($task.Result)." })
            )
        }
    }

    $check = Get-GitHubResult 'version-check.json' 'versionCheck'
    if ($check) {
        $ran = ([datetime]$check.ranAt).ToLocalTime()
        if (($now - $ran).TotalDays -gt 40) {
            $items += [pscustomobject]@{
                Kind = 'stopped'; Key = ('versions|stopped|{0:yyyyMMdd}' -f $now)
                Title = 'The monthly test of newer versions has stopped running'
                Text = @("Last run: $(Format-When $ran).")
            }
        } else {
            # Only what the site runs on today. A newer version that fails is no problem yet; it stands in
            # .github/version-check.json for whoever wants to switch to it (ADR-149).
            $bad = @($check.checks | Where-Object { $_.live -and -not $_.ok })
            if ($bad) {
                $items += [pscustomobject]@{
                    Kind = 'failed'; Key = "versions|$($check.ranAt)"
                    Title = "The monthly test on $(Format-When $ran) found a problem with what the site uses today"
                    Text = @($bad | ForEach-Object { "FAILS: $($_.label)$(if ($_.versions) { " ($($_.versions))" })" })
                }
            }
        }
    }

    $told = Get-GitHubResult 'indexnow.json' 'searchEngines'
    if ($told -and @($told.runs).Count -gt 0) {
        $does = 'It tells Bing every day which pages of the site changed. The site itself does not need it.'
        $ran = ([datetime]@($told.runs)[0].at).ToLocalTime()
        if ($told.problem) {
            # Once per problem, and again only when it worked in between
            $items += [pscustomobject]@{
                Kind = 'failed'; Key = "bing|$($told.lastAccepted)|$($told.problem)"
                Title = "Telling Bing about changed pages failed on $(Format-When $ran)"
                Text = @($does, $told.problem)
            }
        } elseif (($now - $ran).TotalDays -gt 5) {
            $items += [pscustomobject]@{
                Kind = 'stopped'; Key = ('bing|stopped|{0:yyyyMMdd}' -f $now)
                Title = 'Telling Bing about changed pages has stopped running'
                Text = @($does, "Last run: $(Format-When $ran).")
            }
        }
    }

    # The daily copy of the price history to Google Drive (ADR-147). It runs after the price calculation,
    # so with that task switched off it isn't expected either.
    $copyFile = Join-Path $homeDir 'GmaS-data/price-copy/state.json'
    $copy = if (Test-Path $copyFile) { try { Get-Content $copyFile -Raw -Encoding utf8 | ConvertFrom-Json } catch { $null } } else { $null }
    if ($copy -and -not ($tasks | Where-Object { $_.Name -eq 'GmaS Derive Facts' -and $_.Disabled })) {
        $does = 'After the prices it saves the deals, the gas price and the state''s sales for looking back, and copies all of it to your Google Drive. The site itself does not need it, and the earlier copies are still there.'
        $began = [datetime]$copy.startedAt
        $unfinished = -not $copy.endedAt -and ($now - $began).TotalHours -gt 4
        if ($copy.problem -or $unfinished) {
            $items += [pscustomobject]@{
                Kind = 'failed'; Key = ('copy|{0:s}' -f $began)
                Title = "Saving the price history failed on $(Format-When $began)"
                Text = @($does, $(if ($copy.problem) { "Its log says: $($copy.problem)" } else { 'It started but never finished.' }))
            }
        } elseif (($now - $began).TotalDays -gt 2.25) {
            $items += [pscustomobject]@{
                Kind = 'stopped'; Key = ('copy|stopped|{0:yyyyMMdd}' -f $now)
                Title = 'Saving the price history has stopped running'
                Text = @($does, "Last run: $(Format-When $began).")
            }
        }
    }

    $seen = if (Test-Path $seenFile) { @(Get-Content $seenFile -Encoding utf8) } else { @() }
    [pscustomobject]@{ Items = @($items | Where-Object { $seen -notcontains $_.Key }); Quiet = $quiet }
}

function Get-WindowText($found) {
    $out = @()
    foreach ($i in $found.Items) { $out += $i.Title; $out += @($i.Text | Where-Object { $_ }); $out += '' }
    $out += 'To have it fixed, tell Claude what this window says.'
    $out += ''
    $out += $found.Quiet
    return (($out -join "`r`n").TrimEnd())
}

function Get-WindowTitle($found) {
    $n = @($found.Items).Count
    return "gmaslist.com: $n problem$(if ($n -ne 1) { 's' }) on this PC"
}

function Save-Seen($keys) {
    if (-not (Test-Path $StateDir)) { New-Item -ItemType Directory -Path $StateDir -Force | Out-Null }
    $old = if (Test-Path $seenFile) { @(Get-Content $seenFile -Encoding utf8) } else { @() }
    Set-Content -Path $seenFile -Value @(@($old + $keys) | Select-Object -Unique | Select-Object -Last 200) -Encoding utf8
}

function Update-Window {
    $script:form.Text = Get-WindowTitle $script:found
    $script:box.Text = Get-WindowText $script:found
}

# In a function so that its Windows-only types are only looked up when a window is really shown.
function Show-Window {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    # The runner starts this script with a hidden window, and Windows can apply that to the first window a
    # process opens. So the form is shown once more by hand, and the test reads back that it is visible.
    Add-Type -Namespace Gmas -Name Native -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr hWnd);
[DllImport("user32.dll")] public static extern System.IntPtr SendMessage(System.IntPtr hWnd, int msg, System.IntPtr wParam, System.IntPtr lParam);
'@

    $script:form = New-Object System.Windows.Forms.Form
    $script:form.ClientSize = New-Object System.Drawing.Size(640, 400)
    $script:form.StartPosition = 'CenterScreen'
    $script:form.TopMost = $true
    $script:form.MinimizeBox = $false
    $script:form.Icon = [System.Drawing.SystemIcons]::Warning
    $script:form.Font = New-Object System.Drawing.Font('Segoe UI', 10)
    if ($TestCloseMs) { $script:form.Opacity = 0; $script:form.ShowInTaskbar = $false }

    $script:box = New-Object System.Windows.Forms.TextBox
    $script:box.Multiline = $true
    $script:box.ReadOnly = $true
    $script:box.ScrollBars = 'Vertical'
    $script:box.TabStop = $false
    $script:box.BackColor = [System.Drawing.SystemColors]::Window
    $script:box.Location = New-Object System.Drawing.Point(12, 12)
    $script:box.Size = New-Object System.Drawing.Size(616, 330)
    $script:box.Anchor = 'Top,Bottom,Left,Right'

    $script:ok = New-Object System.Windows.Forms.Button
    $script:ok.Text = 'OK'
    $script:ok.Size = New-Object System.Drawing.Size(100, 32)
    $script:ok.Location = New-Object System.Drawing.Point(528, 356)
    $script:ok.Anchor = 'Bottom,Right'
    $script:ok.Add_Click({ $script:form.Close() })
    # OK and the X both end here. When Windows shuts down the reason is another one, so nothing is marked
    # as seen and the next run shows it again.
    $script:form.Add_FormClosing({
        if ("$($_.CloseReason)" -eq 'UserClosing' -and $script:found.Items) {
            Save-Seen @($script:found.Items | ForEach-Object { $_.Key })
        }
    })
    $script:form.Controls.AddRange(@($script:box, $script:ok))

    Update-Window

    $script:form.Add_Shown({ [void][Gmas.Native]::ShowWindow($script:form.Handle, 1); $script:ok.Select() })

    $script:timer = New-Object System.Windows.Forms.Timer
    $script:timer.Interval = if ($TestCloseMs) { $TestCloseMs } else { 300000 }
    $script:timer.Add_Tick({
        if ($TestCloseMs) {
            $script:timer.Stop()
            if (-not (Test-Path $StateDir)) { New-Item -ItemType Directory -Path $StateDir -Force | Out-Null }
            [pscustomobject]@{ visible = [Gmas.Native]::IsWindowVisible($script:form.Handle); title = $script:form.Text; text = $script:box.Text } |
                ConvertTo-Json | Set-Content -Path (Join-Path $StateDir 'shown.json') -Encoding utf8
            # 0x0112, 0xF060: the message Windows sends when the X is clicked
            if ($TestCloseByX) { [void][Gmas.Native]::SendMessage($script:form.Handle, 0x0112, [IntPtr]0xF060, [IntPtr]::Zero) }
            else { $script:ok.PerformClick() }
            return
        }
        $script:found = Get-Findings
        if ($script:found.Items) { Update-Window } else { $script:form.Close() }
    })
    $script:timer.Start()
    [System.Windows.Forms.Application]::Run($script:form)
    $script:timer.Dispose()
}

if ($WaitForPid -gt 0) {
    Wait-Process -Id $WaitForPid -Timeout 7200 -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 10   # Task Scheduler records the result just after the process ends
}

$script:found = Get-Findings
if ($List) {
    [pscustomobject]@{
        title = $(if ($script:found.Items) { Get-WindowTitle $script:found } else { '' })
        text  = $(if ($script:found.Items) { Get-WindowText $script:found } else { '' })
        keys  = @($script:found.Items | ForEach-Object { $_.Key })
        quiet = @($script:found.Quiet)
    } | ConvertTo-Json -Depth 4
    exit 0
}
if (-not $script:found.Items) { exit 0 }

# One window at a time: an open one picks up the new failure at its next 5-minute look.
$mutexName = if ($TestCloseMs) { "GmaSTaskAlertTest$PID" } else { 'Local\GmaSTaskAlert' }
$mutex = New-Object System.Threading.Mutex($false, $mutexName)
$mine = $false
try { $mine = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $mine = $true }
if (-not $mine) { exit 0 }

try { Show-Window } finally { $mutex.ReleaseMutex() }
