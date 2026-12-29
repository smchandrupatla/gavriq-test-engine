# Every 2 hours (owner request 2026-12-29): shut down what has not been running for 5 hours. Removes containers stopped that
# long, and stops ones unhealthy or crash-looping that long. Never touches a volume; the 5-minute docker-reclaim.mjs then
# removes the images and cache nothing uses.
#
#   powershell -ExecutionPolicy Bypass -File scripts\ops\docker-idle-shutdown.ps1 [-Hours 5] [-WhatIf]
#   Install:  ... docker-idle-shutdown.ps1 -Register
param([int]$Hours = 5, [switch]$WhatIf, [switch]$Register)

if ($Register) {
  $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(10) -RepetitionInterval (New-TimeSpan -Hours 2)
  Register-ScheduledTask -TaskName 'GAVRIQ-DockerIdleShutdown' -Action $action -Trigger $trigger -Force | Out-Null
  return
}

$log = Join-Path $PSScriptRoot '..\..\logs\docker-reclaim\idle-shutdown.log'
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
function Write-Line($m) { "$((Get-Date).ToUniversalTime().ToString('s'))Z $m" | Tee-Object -FilePath $log -Append }

# "Not running for 5 hours" only counts while the machine was on: after a night switched off, people get 5 hours to start things.
$up = (Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
if ($up.TotalHours -lt $Hours) { Write-Line "skipped: Windows started under $Hours hours ago"; return }

$ids = @(docker ps -aq)
if ($LASTEXITCODE -ne 0) { Write-Line 'skipped: Docker is not answering'; return }
if (-not $ids.Count) { return }

$cutoff = (Get-Date).ToUniversalTime().AddHours(-$Hours)
$done = 0
foreach ($c in (docker inspect $ids | ConvertFrom-Json)) {
  $s = $c.State
  $name = $c.Name.TrimStart('/')
  $verb = $null
  if ($s.Status -in 'exited', 'dead' -and ([datetime]$s.FinishedAt).ToUniversalTime() -lt $cutoff) { $verb = 'rm' }
  elseif ($s.Status -eq 'created' -and ([datetime]$c.Created).ToUniversalTime() -lt $cutoff) { $verb = 'rm' }
  elseif ($s.Status -eq 'restarting' -and ([datetime]$c.Created).ToUniversalTime() -lt $cutoff -and $c.RestartCount -ge 100) { $verb = 'stop' }
  elseif ($s.Status -eq 'running' -and $s.Health.Status -eq 'unhealthy') {
    # The streak resets on any good check, so a container that is only slow under load is never stopped.
    $interval = [double]$c.Config.Healthcheck.Interval / 1e9
    if (-not $interval) { $interval = 30 }
    if ($s.Health.FailingStreak * $interval -ge $Hours * 3600) { $verb = 'stop' }
  }
  if (-not $verb) { continue }
  $done++
  if ($WhatIf) { Write-Line "would $verb $name ($($s.Status))"; continue }
  docker $verb $name | Out-Null
  Write-Line "$verb $name ($($s.Status)) exit $LASTEXITCODE"
}
Write-Line "$done container(s) not running for $Hours hours$(if ($WhatIf) { ' (dry run)' })"
