# Read-only preflight for a spare Windows execution host. Does not install,
# authenticate, change power settings, start apps, or copy credentials.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$taskOS = Get-CimInstance Win32_OperatingSystem
$taskMachine = Get-CimInstance Win32_ComputerSystem
$taskProcessors = @(Get-CimInstance Win32_Processor)
$taskLocal = [Environment]::GetFolderPath('LocalApplicationData')
$taskRoot = Join-Path $taskLocal 'Agent Hub'
$taskVolume = Get-CimInstance Win32_LogicalDisk -Filter ("DeviceID='{0}'" -f ([IO.Path]::GetPathRoot($taskLocal).TrimEnd('\')))
$taskMemory = [math]::Round($taskMachine.TotalPhysicalMemory / 1GB, 1)
$taskFree = [math]::Round($taskVolume.FreeSpace / 1GB, 1)
$taskCores = ($taskProcessors | Measure-Object NumberOfLogicalProcessors -Sum).Sum
$taskVirtKnown = @($taskProcessors | Where-Object { $null -ne $_.VirtualizationFirmwareEnabled }).Count -gt 0
$taskVirtEnabled = @($taskProcessors | Where-Object VirtualizationFirmwareEnabled).Count -gt 0
$taskIsX64 = [Environment]::Is64BitOperatingSystem -and $env:PROCESSOR_ARCHITECTURE -eq 'AMD64'
$taskFindings = @()
if (-not $taskIsX64) { $taskFindings += 'The existing BlueStacks installer requires Windows x64.' }
if ($taskMemory -lt 8) { $taskFindings += 'Below the 8 GB planning minimum; use a larger host for the full app stack.' }
elseif ($taskMemory -lt 16) { $taskFindings += '16 GB RAM is recommended when several Android apps and the browser run together.' }
if ($taskFree -lt 50) { $taskFindings += 'Less than 50 GB free on the application volume. Make space before installation.' }
if ($taskCores -lt 4) { $taskFindings += 'Fewer than 4 logical processors; concurrent Android tasks may be slow.' }
if ($taskVirtKnown -and -not $taskVirtEnabled -and -not $taskMachine.HypervisorPresent) {
    $taskFindings += 'Firmware virtualization appears disabled; verify before installing the Android runtime.'
}
[pscustomobject]@{
    checkedAt = [DateTime]::UtcNow.ToString('o')
    mode = 'read-only-preflight'
    windows = $taskOS.Caption
    architectureX64 = $taskIsX64
    ramGB = $taskMemory
    logicalProcessors = $taskCores
    applicationVolumeFreeGB = $taskFree
    firmwareVirtualization = $(if ($taskVirtKnown) { $taskVirtEnabled } else { $null })
    hypervisorPresent = [bool]$taskMachine.HypervisorPresent
    hubInstalled = Test-Path -LiteralPath (Join-Path $taskRoot 'AgentHub.exe') -PathType Leaf
    blueStacksInstalled = (Test-Path -LiteralPath "$env:ProgramFiles/BlueStacks_nxt/HD-Player.exe") -or
        (Test-Path -LiteralPath "$env:ProgramFiles/BlueStacks_polar/HD-Player.exe")
    planningMinimumMet = $taskIsX64 -and $taskMemory -ge 8 -and $taskFree -ge 50
    providerLoginsVerified = $false
    pcIndependentOperationVerified = $false
    findings = @($taskFindings)
    next = 'Authenticate the real services on this host, migrate with a single active sender, then verify mobile requests and approvals while the previous PC is stopped.'
} | ConvertTo-Json -Depth 4
