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
    cloudResourcesCreatedByThisCheck = $false
    newPaidModelApiConfiguredByThisCheck = $false
} | ConvertTo-Json
