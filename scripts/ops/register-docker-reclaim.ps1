# Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
# Registers (or removes) the Windows scheduled task GAVRIQ-TestEngine-DockerReclaim, which runs scripts/ops/docker-reclaim.mjs
# every few minutes to reclaim Docker space on this development host. It is the Test Engine's own copy of the routine that Sand Bench
# registers as SandBench-DockerReclaim, so reclaiming carries on when the Sand Bench checkout or its task is gone. Run it once per
# machine, as the user who runs Docker Desktop; no administrator rights are needed. The two tasks never prune together: a run that finds
# the other one working steps aside.
#
#   powershell -ExecutionPolicy Bypass -File scripts\ops\register-docker-reclaim.ps1              # every 5 minutes
#   powershell -ExecutionPolicy Bypass -File scripts\ops\register-docker-reclaim.ps1 -Minutes 60
#   powershell -ExecutionPolicy Bypass -File scripts\ops\register-docker-reclaim.ps1 -Remove
#
# The task runs only while that user is signed in, which is also the only time Docker Desktop runs. What each run did
# is in logs\docker-reclaim\reclaim.log and last.json. The task's own "last result" is always 0, because the program
# is started through conhost (see below), so read the log, not the Task Scheduler column.
param(
  [int]$Minutes = 5,
  [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$name = 'GAVRIQ-TestEngine-DockerReclaim'

if ($Remove) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  "Removed scheduled task $name"
  return
}

if ($Minutes -lt 5) { throw "Minutes must be 5 or more: one run can take several minutes when there is a lot to remove." }
$script = Join-Path $Repo 'scripts\ops\docker-reclaim.mjs'
if (-not (Test-Path $script)) { throw "Not found: $script. Pass -Repo with the path of the gavriq-test-engine checkout." }
# The full path of node is stored in the task, so it does not depend on the PATH the task happens to get.
$node = (Get-Command node -ErrorAction Stop).Source

# conhost --headless starts a console program with no window. Without it a console window would flash on screen
# every half hour. The cost: conhost does not pass the program's exit code on.
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless `"$node`" `"$script`"" -WorkingDirectory $Repo
# No RepetitionDuration means "repeat indefinitely"; the trigger survives sign-out and restart.
# First run on the next 5-minute mark plus two and a half minutes, so it falls between the runs of Sand Bench's own task.
$now = Get-Date
$first = $now.Date.AddMinutes([math]::Ceiling($now.TimeOfDay.TotalMinutes / 5) * 5 + 2.5)
if ($first -le $now.AddSeconds(30)) { $first = $first.AddMinutes(5) }
$trigger = New-ScheduledTaskTrigger -Once -At $first -RepetitionInterval (New-TimeSpan -Minutes $Minutes)
# IgnoreNew: a run that is still going is never doubled. StartWhenAvailable: a run missed while the machine slept
# happens at wake-up. The battery switches matter on a laptop, where the defaults would silently stop the routine.
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 25)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
  -Description 'GAVRIQ Test Engine: reclaims Docker space (stopped containers, unused images and networks, build cache; never volumes) and old browser profile folders in the workers. scripts/ops/docker-reclaim.mjs, a fork of Sand Bench KAN-2766.' `
  -Force | Out-Null
"Registered ${name}: every $Minutes min, first run at $($first.ToString('HH:mm:ss')), repo $Repo. Log: $(Join-Path $Repo 'logs\docker-reclaim\reclaim.log')"
