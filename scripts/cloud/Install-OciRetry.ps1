param(
  [string]$StateDirectory = (Join-Path $env:LOCALAPPDATA 'Agent Hub\oci-staging'),
  [string]$ConfigFile
)
$ErrorActionPreference = 'Stop'
$stateRoot = [IO.Path]::GetFullPath($StateDirectory)
$python = Join-Path $stateRoot 'oci-cli\Scripts\pythonw.exe'
$watcher = Join-Path $stateRoot 'Watch-KirioArm.py'
if (!(Test-Path -LiteralPath $python)) { throw 'Install the official OCI CLI environment first.' }
if ($ConfigFile) {
  $configPath = [IO.Path]::GetFullPath($ConfigFile)
  if (!(Test-Path -LiteralPath $configPath -PathType Leaf)) { throw 'OCI configuration was not found.' }
  $pointer = @{ config = $configPath } | ConvertTo-Json -Compress
  [IO.File]::WriteAllText((Join-Path $stateRoot 'arm-retry-config.json'), $pointer, [Text.UTF8Encoding]::new($false))
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Watch-KirioArm.py') -Destination $watcher -Force
$action = New-ScheduledTaskAction -Execute $python -Argument ('"' + $watcher + '"') -WorkingDirectory $stateRoot
# With no RepetitionDuration this trigger repeats indefinitely. The former task
# stopped after 23h30m, even though its Enabled field remained true.
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 8) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'Kirio OCI ARM Retry' -Action $action -Trigger $trigger `
  -Settings $settings -Principal $principal -Force | Out-Null
Get-ScheduledTaskInfo -TaskName 'Kirio OCI ARM Retry' | Select-Object LastRunTime,NextRunTime,LastTaskResult

