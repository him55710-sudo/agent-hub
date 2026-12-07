# Read-only readiness check; never starts an application or changes a setting.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$taskHubRoot = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Agent Hub'
$taskEgo = Get-Command ego-browser -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $taskEgo) {
    $taskSearchPath = @([Environment]::GetEnvironmentVariable('Path', 'User'), [Environment]::GetEnvironmentVariable('Path', 'Machine')) -join ';'
    foreach ($taskFolder in ($taskSearchPath -split ';' | Where-Object { $_ })) {
        foreach ($taskName in 'ego-browser.cmd','ego-browser.exe','ego-browser.ps1','ego-browser') {
            $taskCandidate = Join-Path ([Environment]::ExpandEnvironmentVariables($taskFolder.Trim('"'))) $taskName
            if (Test-Path -LiteralPath $taskCandidate -PathType Leaf) { $taskEgo = @{ Source = $taskCandidate }; break }
        }
        if ($taskEgo) { break }
    }
}
$taskHubReachable = $false
$taskAndroidConnected = $null
$taskAutoReceive = $false
try {
    $taskRoot = Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:39217/' -TimeoutSec 8
    $taskHubReachable = $taskRoot.StatusCode -eq 200
} catch { }
try {
    $taskAndroid = Invoke-RestMethod 'http://127.0.0.1:39217/api/android-bridge' -TimeoutSec 20
    $taskAndroidConnected = [bool]$taskAndroid.connected
} catch { }
$taskSettings = Join-Path $taskHubRoot 'data/bluestacks-sync.json'
if (Test-Path -LiteralPath $taskSettings) {
    try { $taskAutoReceive = [bool](Get-Content -LiteralPath $taskSettings -Raw | ConvertFrom-Json).enabled } catch { }
}
$taskRoutes = @()
$taskRouteConfig = Join-Path $taskHubRoot 'data/android-bridge.json'
if (Test-Path -LiteralPath $taskRouteConfig -PathType Leaf) {
    try {
        $taskConfig = Get-Content -LiteralPath $taskRouteConfig -Raw | ConvertFrom-Json
        $taskRoutes = @(foreach ($taskRole in 'Cue', 'Pickle', 'Vooy') {
            $taskApp = if ($taskConfig.apps) { $taskConfig.apps.$taskRole }
            if (!$taskApp -or !$taskApp.package -or !$taskApp.input -or !$taskApp.send -or !$taskApp.response) { continue }
            $taskTarget = if ($taskConfig.devices -and $taskConfig.devices.$taskRole) { $taskConfig.devices.$taskRole } else { $taskConfig }
            if ($taskTarget.serial -match '^127\.0\.0\.1:(\d{4,5})$') {
                $taskPort = [int]$Matches[1]
                if ($taskPort -ge 1024 -and $taskPort -le 65535) {
                    [pscustomobject]@{ role = $taskRole; port = $taskPort; runtime = $(if ($taskTarget.runtime) { $taskTarget.runtime } else { 'app-player' }) }
                }
            }
        })
    } catch { }
}
$taskGroupedRoutes = @($taskRoutes | Group-Object port | ForEach-Object {
    [pscustomobject]@{ roles = @($_.Group.role); runtimes = @($_.Group.runtime | Sort-Object -Unique) }
})
$taskAppPlayer = Join-Path $env:ProgramFiles 'BlueStacks_nxt/HD-Player.exe'
$taskManager = Join-Path $env:ProgramFiles 'BlueStacks_nxt/HD-MultiInstanceManager.exe'
$taskPlayerConfig = Join-Path $env:ProgramData 'BlueStacks_nxt/bluestacks.conf'
$taskInstanceCount = $null
$taskPlayerAdb = $null
if (Test-Path -LiteralPath $taskPlayerConfig -PathType Leaf) {
    try {
        $taskInstances = @{ }
        foreach ($taskLine in Get-Content -LiteralPath $taskPlayerConfig) {
            if ($taskLine -match '^bst\.instance\.([a-zA-Z0-9_-]+)\.(?:adb_port|status\.adb_port)=') {
                $taskInstances[$Matches[1]] = $true
            } elseif ($taskLine -match '^bst\.enable_adb_access="([01])"$') {
                $taskPlayerAdb = $Matches[1] -eq '1'
            }
        }
        $taskInstanceCount = $taskInstances.Count
    } catch { }
}
$taskPlayerProcesses = @(Get-Process -Name 'HD-Player' -ErrorAction SilentlyContinue)
$taskRunningPlayers = if (!($taskPlayerProcesses | Where-Object { !$_.Path })) {
    @($taskPlayerProcesses | Where-Object { $_.Path -eq $taskAppPlayer }).Count
}
[pscustomobject]@{
    checkedAt = [DateTime]::UtcNow.ToString('o')
    selectedEnvironment = 'local-windows-plus-ego-lite'
    egoCommandFound = [bool]$taskEgo
    egoCommand = $(if ($taskEgo) { $taskEgo.Source } else { $null })
    egoBrowserTaskVerifiedByThisCheck = $false
    hubReachable = $taskHubReachable
    androidConnected = $taskAndroidConnected
    androidStatusChecked = $null -ne $taskAndroidConnected
    androidAutomaticReceiving = $taskAutoReceive
    androidConfiguredDevices = $taskGroupedRoutes
    appPlayer = [pscustomobject]@{
        executableFound = Test-Path -LiteralPath $taskAppPlayer -PathType Leaf
        multiInstanceManagerFound = Test-Path -LiteralPath $taskManager -PathType Leaf
        configuredInstances = $taskInstanceCount
        adbEnabled = $taskPlayerAdb
        runningPlayers = $taskRunningPlayers
    }
    cloudResourcesCreatedByThisCheck = $false
    newPaidModelApiConfiguredByThisCheck = $false
} | ConvertTo-Json -Depth 5
