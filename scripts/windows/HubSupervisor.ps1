[CmdletBinding()]
param(
    [string]$HubRoot,
    [switch]$ProbeOnly
)

$ErrorActionPreference = 'Stop'
if (-not $HubRoot) { $HubRoot = Split-Path -Parent $PSScriptRoot }
$port = 39217
$address = "http://127.0.0.1:$port"
$logFolder = Join-Path $HubRoot 'ops\reports'
New-Item -ItemType Directory -Path $logFolder -Force | Out-Null
$dependencies = [ordered]@{}

function Write-HealthRecord([string]$State, $Health = $null) {
    $now = [DateTime]::UtcNow
    $record = [ordered]@{ at = $now.ToString('o'); state = $State }
    if ($dependencies.Count) { $record.desktop = $dependencies }
    if ($null -ne $Health) { $record.health = $Health }
    $path = Join-Path $logFolder ('{0:yyyy-MM-dd}.jsonl' -f $now)
    [IO.File]::AppendAllText($path, (($record | ConvertTo-Json -Depth 8 -Compress) + "`n"))
    Write-Output $State
}

function Get-LocalJson([string]$Route, [int]$TimeoutMs = 5000) {
    $request = [Net.HttpWebRequest]::Create($address + $Route)
    $request.Proxy = $null
    $request.AllowAutoRedirect = $false
    $request.Timeout = $TimeoutMs
    $request.ReadWriteTimeout = $TimeoutMs
    $response = $request.GetResponse()
    try {
        $reader = [IO.StreamReader]::new($response.GetResponseStream())
        try { $reader.ReadToEnd() | ConvertFrom-Json }
        finally { $reader.Dispose() }
    } finally { $response.Dispose() }
}

function Test-ConnectionRefused([Exception]$Failure) {
    for ($cause = $Failure; $null -ne $cause; $cause = $cause.InnerException) {
        if ($cause -is [Net.Sockets.SocketException]) {
            return $cause.SocketErrorCode -eq [Net.Sockets.SocketError]::ConnectionRefused
        }
    }
    return $false
}

function Get-ConnectionConfig([string]$Name) {
    $path = Join-Path $HubRoot "data\$Name.json"
    if (Test-Path -LiteralPath $path) { Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json }
}

function Get-RecentHealthRecords([DateTimeOffset]$Now) {
    foreach ($day in @($Now.UtcDateTime.AddDays(-1), $Now.UtcDateTime)) {
        $path = Join-Path $logFolder ('{0:yyyy-MM-dd}.jsonl' -f $day)
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
        foreach ($line in (Get-Content -LiteralPath $path -Tail 24 -Encoding UTF8)) {
            try { $line | ConvertFrom-Json -ErrorAction Stop }
            catch { continue }
        }
    }
}

function Get-EngineRecoveryState($Health, $Records, [DateTimeOffset]$Now) {
    $engine = $Health.engine
    if ($engine.state -ne 'stale' -or -not $engine.startedAt) { return 'engine-stale' }
    $lastTick = if ($engine.lastSuccessfulTick) { [DateTimeOffset]$engine.lastSuccessfulTick } else { [DateTimeOffset]$engine.startedAt }
    if (($Now - $lastTick).TotalSeconds -lt 90) { return 'engine-stale' }

    $earlier = $null
    foreach ($record in $Records) {
        if (-not $record.at) { continue }
        $age = ($Now - [DateTimeOffset]$record.at).TotalSeconds
        if ($age -lt 0) { continue }
        if ($record.state -eq 'engine-restart-attempt' -and $age -lt 1200) { return 'engine-restart-cooldown' }
        if ($record.state -in 'hub-ready','hub-ready-legacy','unexpected-listener','hub-offline',
            'restart-requested','hub-probe-failed','health-probe-failed','unexpected-health-response') { $earlier = $null }
        if ($age -ge 60 -and $age -le 600 -and $record.state -in 'engine-stale','engine-restart-deferred' -and
            $record.health.engine.state -eq 'stale' -and $record.health.engine.startedAt -eq $engine.startedAt -and
            $record.health.engine.lastSuccessfulTick -eq $engine.lastSuccessfulTick) {
            $earlier = $record
        }
    }
    if (-not $earlier) { return 'engine-stale' }
    if ($null -eq $engine.busyJobs -or $engine.busyJobs -ne 0) { return 'engine-restart-deferred' }
    return 'engine-recovery-ready'
}

function Test-HubIdleForRecovery($Engine) {
    try {
        $android = Get-LocalJson '/api/android-bridge' 18000
        if ($android.busy -isnot [bool] -or $android.busy) { return $false }
        $live = Get-LocalJson '/api/live'
        if ($null -eq $live.rooms -or
            @($live.rooms | ForEach-Object { $_.sessions } | Where-Object status -in 'working','waiting').Count -gt 0) {
            return $false
        }
        $log = Get-ConnectionConfig 'roundtable'
        if ($log -and ($log.version -ne 1 -or @($log.jobs | Where-Object status -in 'queued','running').Count -gt 0)) {
            return $false
        }
        $fresh = Get-LocalJson '/api/operations-health'
        return $fresh.ok -eq $true -and $fresh.engine.state -eq 'stale' -and
            $fresh.engine.startedAt -eq $Engine.startedAt -and $fresh.engine.lastSuccessfulTick -eq $Engine.lastSuccessfulTick -and
            $null -ne $fresh.engine.busyJobs -and $fresh.engine.busyJobs -eq 0
    } catch { return $false }
}

function Restart-StaleHub($Health) {
    $launcher = Join-Path $HubRoot 'AgentHub.exe'
    $node = Join-Path $HubRoot 'runtime\node-v24.22.3-win-x64\node.exe'
    if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) { return 'launcher-missing' }
    $process = $null
    try {
        $identity = [IO.File]::ReadAllLines((Join-Path $HubRoot 'server.pid'))
        $ownerId = 0
        $ticks = [long]0
        if ($identity.Length -ne 2 -or -not [int]::TryParse($identity[0], [ref]$ownerId) -or
            -not [long]::TryParse($identity[1], [ref]$ticks)) { return 'engine-restart-unowned' }
        $listeners = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop)
        if ($listeners.Count -eq 0 -or @($listeners | Where-Object OwningProcess -ne $ownerId).Count) {
            return 'engine-restart-unowned'
        }
        $process = [Diagnostics.Process]::GetProcessById($ownerId)
        $null = $process.Handle
        if ($process.StartTime.ToUniversalTime().Ticks -ne $ticks -or
            -not [string]::Equals($process.MainModule.FileName, $node, [StringComparison]::OrdinalIgnoreCase)) {
            return 'engine-restart-unowned'
        }
        if (-not (Test-HubIdleForRecovery $Health.engine)) { return 'engine-restart-deferred' }

        Write-HealthRecord 'engine-restart-attempt' $Health | Out-Null
        $process.Kill()
        if (-not $process.WaitForExit(5000)) { return 'engine-restart-stop-timeout' }
        Start-Process -FilePath $launcher -ArgumentList '--background' -WorkingDirectory $HubRoot -WindowStyle Hidden
        return 'engine-restart-requested'
    } catch { return 'engine-restart-failed' }
    finally { if ($process) { $process.Dispose() } }
}

function Test-DesktopWindow([int[]]$ProcessIds, [string]$Title) {
    if (-not $ProcessIds.Count) { return $false }
    if (-not ('AutossDesktopWindowProbe' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class AutossDesktopWindowProbe {
    private delegate bool Callback(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Callback callback, IntPtr data);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
    public static bool Exists(int[] ids, string title) {
        var wanted = new HashSet<int>(ids);
        bool found = false;
        EnumWindows(delegate(IntPtr window, IntPtr data) {
            uint pid; GetWindowThreadProcessId(window, out pid);
            if (!wanted.Contains((int)pid) || !IsWindowVisible(window)) return true;
            var text = new StringBuilder(512); GetWindowText(window, text, text.Capacity);
            if (String.Equals(text.ToString(), title, StringComparison.Ordinal)) { found = true; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }
}
'@
    }
    return [AutossDesktopWindowProbe]::Exists($ProcessIds, $Title)
}

function Ensure-DesktopApp([string]$Shortcut, [string]$ProcessName, [string]$StoreAppId = '', [string]$WindowTitle = '') {
    $session = [Diagnostics.Process]::GetCurrentProcess().SessionId
    $processes = @(Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | Where-Object SessionId -eq $session)
    if ($processes.Count -and (-not $WindowTitle -or @($processes | Where-Object MainWindowTitle -eq $WindowTitle).Count -or
        (Test-DesktopWindow @($processes.Id) $WindowTitle))) {
        return 'running'
    }
    if ($ProbeOnly) { return 'stopped' }

    $folders = @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'))
    $link = Get-ChildItem -LiteralPath $folders -Filter "$Shortcut.lnk" -File -Recurse -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if (-not $link) {
        # Cue is installed from Microsoft Store and has no Programs shortcut.
        # Resolve only the exact known package/app identity; never a searched executable.
        if ($StoreAppId -ne 'ManusAI.CuebyManus_vajzd2mq3s8wj!CueApp') { return 'shortcut-missing' }
        $installed = @(Get-StartApps -ErrorAction SilentlyContinue | Where-Object AppID -eq $StoreAppId)
        if ($installed.Count -ne 1) { return 'store-app-missing' }
        try {
            Start-Process -FilePath (Join-Path $env:WINDIR 'explorer.exe') -ArgumentList ('shell:AppsFolder\' + $StoreAppId) -WindowStyle Hidden
            return 'start-requested'
        } catch { return 'start-failed' }
    }
    try {
        Start-Process -FilePath $link.FullName -WindowStyle Hidden
        return 'start-requested'
    } catch { return 'start-failed' }
}

function Ensure-GatewayTunnel($Gateway) {
    if ($Gateway.tunnelId -notmatch '^[a-z0-9][a-z0-9.-]{2,79}$' -or $Gateway.key -notmatch '^[0-9a-f]{64}$') {
        return 'invalid-config'
    }
    $executable = Join-Path $HubRoot 'runtime\devtunnel.exe'
    if (-not (Test-Path -LiteralPath $executable -PathType Leaf)) { return 'client-missing' }
    try {
        $session = [Diagnostics.Process]::GetCurrentProcess().SessionId
        $tunnelArgument = '\s+host\s+"?' + [regex]::Escape($Gateway.tunnelId) + '"?(?:\s|$)'
        $running = Get-CimInstance -ClassName Win32_Process -Filter "Name='devtunnel.exe'" -ErrorAction Stop |
            Where-Object { $_.SessionId -eq $session -and $_.ExecutablePath -eq $executable -and $_.CommandLine -match $tunnelArgument }
        if ($running) { return 'running' }
        if ($ProbeOnly) { return 'stopped' }
        $http = @(Get-NetTCPConnection -State Listen -LocalPort 39217 -ErrorAction SilentlyContinue)
        $gatewayPort = @(Get-NetTCPConnection -State Listen -LocalPort 39218 -ErrorAction SilentlyContinue |
            Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.OwningProcess -in $http.OwningProcess })
        if (-not $gatewayPort) { return 'gateway-starting' }
        Start-Process -FilePath $executable -ArgumentList 'host',$Gateway.tunnelId -WindowStyle Hidden `
            -RedirectStandardOutput (Join-Path $logFolder 'tunnel-stdout.log') `
            -RedirectStandardError (Join-Path $logFolder 'tunnel-stderr.log')
        return 'start-requested'
    } catch { return 'probe-or-start-failed' }
}

$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$maintenance = [Threading.Mutex]::new($false, "Local\AgentHubInstaller-$sid")
$ownsGate = $false
try {
    try { $ownsGate = $maintenance.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $ownsGate = $true }
    if (-not $ownsGate) {
        $snapshot = $null
        if (Test-Path -LiteralPath (Join-Path $HubRoot 'data\contest-desk.json') -PathType Leaf) {
            try { $snapshot = Get-LocalJson '/api/operations-health' }
            catch { }
        }
        if ($snapshot.ok -ne $true) { $snapshot = $null }
        Write-HealthRecord 'maintenance' $snapshot
        return
    }

    try {
        $cue = Get-ConnectionConfig 'cue-desktop'
        if ($cue.enabled) {
            $dependencies.cue = if ($cue.manualLaunchOnly -eq $true) {
                'manual-only'
            } else {
                Ensure-DesktopApp 'Cue' 'Cue' 'ManusAI.CuebyManus_vajzd2mq3s8wj!CueApp' 'Cue'
            }
        }
        $android = Get-ConnectionConfig 'android-bridge'
        if ($android.apps -and @($android.apps.PSObject.Properties).Count -gt 0) {
            $dependencies.android = if ($android.manualLaunchOnly -eq $true) {
                'manual-only'
            } else {
                $shortcut = if ($android.runtime -eq 'desktop') { 'BlueStacks Desktop' } else { 'BlueStacks 5' }
                $title = if ($android.runtime -eq 'desktop') { 'BlueStacks Desktop' } else { '' }
                Ensure-DesktopApp $shortcut 'HD-Player' '' $title
            }
        }
        $browser = Get-ConnectionConfig 'browser-bridge'
        if ($browser.transport -eq 'ego' -and $browser.egoSpaceId -and -not $browser.paused) {
            $dependencies.ego = Ensure-DesktopApp 'ego (lite)' 'ego'
        }
    } catch { $dependencies.configuration = 'unreadable' }

    try { $status = Get-LocalJson '/api/status' }
    catch {
        if (-not (Test-ConnectionRefused $_.Exception)) {
            Write-HealthRecord 'hub-probe-failed'
            return
        }
        if ($ProbeOnly) { Write-HealthRecord 'hub-offline'; return }

        $launcher = Join-Path $HubRoot 'AgentHub.exe'
        if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) {
            Write-HealthRecord 'launcher-missing'
            return
        }
        Start-Process -FilePath $launcher -ArgumentList '--background' -WorkingDirectory $HubRoot -WindowStyle Hidden
        Write-HealthRecord 'restart-requested'
        return
    }

    if (-not ($status.ok -eq $true -and $status.localMode -eq $true)) {
        Write-HealthRecord 'unexpected-listener'
        return
    }

    try {
        $gateway = Get-ConnectionConfig 'remote-gateway'
        if ($gateway) { $dependencies.gatewayTunnel = Ensure-GatewayTunnel $gateway }
    } catch { $dependencies.gatewayTunnel = 'configuration-unreadable' }

    try { $health = Get-LocalJson '/api/operations-health' }
    catch {
        $cause = $_.Exception
        while ($cause -and $cause -isnot [Net.WebException]) { $cause = $cause.InnerException }
        $state = if ($cause -and $cause.Response -and [int]$cause.Response.StatusCode -eq 404) {
            'hub-ready-legacy'
        } else { 'health-probe-failed' }
        Write-HealthRecord $state
        return
    }
    if ($health.ok -ne $true) { Write-HealthRecord 'unexpected-health-response'; return }
    $state = if ($health.engine.state -eq 'running') { 'hub-ready' } else { 'engine-stale' }
    if ($state -eq 'engine-stale' -and -not $ProbeOnly) {
        $now = [DateTimeOffset]::UtcNow
        $records = @(Get-RecentHealthRecords $now)
        try { $state = Get-EngineRecoveryState $health $records $now }
        catch { $state = 'engine-restart-evidence-invalid' }
        if ($state -eq 'engine-recovery-ready') { $state = Restart-StaleHub $health }
    }
    Write-HealthRecord $state $health
} finally {
    if ($ownsGate) { $maintenance.ReleaseMutex() }
    $maintenance.Dispose()
}
