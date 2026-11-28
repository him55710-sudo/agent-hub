[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$root = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Agent Hub'
$launcher = Join-Path $root 'AgentHub.exe'
if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) { throw 'Install Agent Hub before installing its watchdog.' }

$ops = Join-Path $root 'ops'
New-Item -ItemType Directory -Path $ops -Force | Out-Null
$supervisor = Join-Path $ops 'HubSupervisor.ps1'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'HubSupervisor.ps1') -Destination $supervisor -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Get-HubContinuity.ps1') -Destination $ops -Force

$taskName = 'Agent Hub Watchdog'
$powerShell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$action = New-ScheduledTaskAction -Execute $powerShell -WorkingDirectory $ops `
    -Argument ('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "{0}"' -f $supervisor)
$logon = New-ScheduledTaskTrigger -AtLogOn -User $identity.Name
$heartbeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 2)
$heartbeat.Repetition.StopAtDurationEnd = $false
$principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger @($logon, $heartbeat) `
    -Principal $principal -Settings $settings -Description 'Checks the local Agent Hub every two minutes in its Windows desktop session.' -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Output "Agent Hub Watchdog installed. Health reports: $(Join-Path $ops 'reports')"
