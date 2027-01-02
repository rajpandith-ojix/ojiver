<#
.SYNOPSIS
  Registers or removes Windows Task Scheduler jobs to start and stop Ojiver automatically.

.EXAMPLE
  # Run daily from 06:00 AM to 12:00 AM (midnight)
  .\scripts\register-ojiver-schedule.ps1 -StartTime "06:00" -StopTime "00:00"

.EXAMPLE
  # Run daily from 06:00 AM to 12:00 PM (noon)
  .\scripts\register-ojiver-schedule.ps1 -StartTime "06:00" -StopTime "12:00"

.EXAMPLE
  # Run every day at 09:00 AM (no auto-stop)
  .\scripts\register-ojiver-schedule.ps1 -StartTime "09:00"

.EXAMPLE
  # Remove the scheduled tasks
  .\scripts\register-ojiver-schedule.ps1 -Unregister
#>
param(
  [string]$TaskPrefix = "Ojiver",
  [string]$StartTime,
  [string]$StopTime,
  [string]$OnceAt,
  [switch]$AtLogon,
  [switch]$KeepDockerOnStop,
  [switch]$Unregister
)

$ErrorActionPreference = "Stop"

$startTaskName = "$TaskPrefix-AutoStart"
$stopTaskName = "$TaskPrefix-AutoStop"

if ($Unregister) {
  Unregister-ScheduledTask -TaskName $startTaskName -Confirm:$false -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $stopTaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Removed scheduled tasks '$startTaskName' and '$stopTaskName' (if they existed)." -ForegroundColor Yellow
  exit 0
}

$startScriptPath = (Resolve-Path (Join-Path $PSScriptRoot "start-ojiver.ps1")).Path
$stopScriptPath = (Resolve-Path (Join-Path $PSScriptRoot "stop-ojiver.ps1")).Path
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

if ($OnceAt) {
  $dt = [datetime]::Parse($OnceAt)
  $startTrigger = New-ScheduledTaskTrigger -Once -At $dt
  $scheduleDesc = "once at $($dt.ToString('yyyy-MM-dd HH:mm'))"
} elseif ($AtLogon) {
  $startTrigger = New-ScheduledTaskTrigger -AtLogon -User $env:USERNAME
  $scheduleDesc = "at Windows logon for $env:USERNAME"
} elseif ($StartTime) {
  $dt = [datetime]::ParseExact($StartTime, "HH:mm", $null)
  $startTrigger = New-ScheduledTaskTrigger -Daily -At $dt
  $scheduleDesc = "daily at $($dt.ToString('HH:mm'))"
} else {
  Write-Error "Specify -StartTime 'HH:mm' (and optional -StopTime 'HH:mm'), -OnceAt 'yyyy-MM-dd HH:mm', -AtLogon, or -Unregister."
  exit 1
}

$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable

$startAction = New-ScheduledTaskAction `
  -Execute "powershell.exe" `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$startScriptPath`" -Headless" `
  -WorkingDirectory $repoRoot

Register-ScheduledTask `
  -TaskName $startTaskName `
  -Action $startAction `
  -Trigger $startTrigger `
  -Settings $settings `
  -Description "Automatically starts Docker, Ojiver compose services, backend (:4000), and frontend (:3000)." `
  -Force | Out-Null

Write-Host "Registered '$startTaskName' ($scheduleDesc)." -ForegroundColor Green

if ($StopTime) {
  $stopDt = [datetime]::ParseExact($StopTime, "HH:mm", $null)
  $stopTrigger = New-ScheduledTaskTrigger -Daily -At $stopDt
  $stopArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$stopScriptPath`""
  if (-not $KeepDockerOnStop) {
    $stopArgs += " -StopDocker"
  }

  $stopAction = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument $stopArgs `
    -WorkingDirectory $repoRoot

  Register-ScheduledTask `
    -TaskName $stopTaskName `
    -Action $stopAction `
    -Trigger $stopTrigger `
    -Settings $settings `
    -Description "Automatically stops Ojiver frontend (:3000), backend (:4000), compose services, and Docker." `
    -Force | Out-Null

  Write-Host "Registered '$stopTaskName' (daily at $($stopDt.ToString('HH:mm')))." -ForegroundColor Green
}

Write-Host "Task Scheduler jobs updated for start-ojiver.ps1 and stop-ojiver.ps1."
