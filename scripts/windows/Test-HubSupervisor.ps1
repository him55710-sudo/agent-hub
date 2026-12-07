[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$path = Join-Path $PSScriptRoot 'HubSupervisor.ps1'
$ast = [Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$names = @('Get-EngineRecoveryState', 'Test-HubIdleForRecovery', 'Ensure-GatewayTunnel')
foreach ($function in $ast.FindAll({
    param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -in $names
}, $false)) {
    . ([scriptblock]::Create($function.Extent.Text))
}

function Assert-Value($Actual, $Expected, [string]$Case) {
    if ($Actual -ne $Expected) { throw "$Case returned '$Actual', expected '$Expected'." }
}

$now = [DateTimeOffset]::Parse('2026-11-28T00:01:15Z')
$engine = [pscustomobject]@{
    state = 'stale'
    startedAt = $now.AddHours(-1).ToString('o')
    lastSuccessfulTick = $now.AddMinutes(-3).ToString('o')
    busyJobs = 0
}
$health = [pscustomobject]@{ ok = $true; engine = $engine }
$previous = [pscustomobject]@{ at = $now.AddMinutes(-2).ToString('o'); state = 'engine-stale'; health = $health }
$healthy = [pscustomobject]@{ at = $now.AddMinutes(-1).ToString('o'); state = 'hub-ready' }
$retry = [pscustomobject]@{ at = $now.AddMinutes(-5).ToString('o'); state = 'engine-restart-attempt' }

Assert-Value (Get-EngineRecoveryState $health @() $now) 'engine-stale' 'One stale observation'
Assert-Value (Get-EngineRecoveryState $health @($previous) $now) 'engine-recovery-ready' 'Two stale observations across UTC midnight'
Assert-Value (Get-EngineRecoveryState $health @($previous, $healthy) $now) 'engine-stale' 'Intervening healthy response'
Assert-Value (Get-EngineRecoveryState $health @($retry, $previous) $now) 'engine-restart-cooldown' 'Recent restart'
$busyEngine = $engine.PSObject.Copy()
$busyEngine.busyJobs = 1
Assert-Value (Get-EngineRecoveryState @{engine=$busyEngine} @($previous) $now) 'engine-restart-deferred' 'Busy project engine'
$newEngine = $engine.PSObject.Copy()
$newEngine.startedAt = $now.AddMinutes(-2).ToString('o')
$newEngine.lastSuccessfulTick = $null
Assert-Value (Get-EngineRecoveryState @{engine=$newEngine} @($previous) $now) 'engine-stale' 'Different process startup'

function Get-LocalJson([string]$Route, [int]$TimeoutMs) {
    if ($Route -eq $failingRoute) { throw 'Synthetic request failure' }
    return $responses[$Route]
}
function Get-ConnectionConfig([string]$Name) { return $ledger }

$responses = @{
    '/api/android-bridge' = [pscustomobject]@{ busy = $false }
    '/api/live' = [pscustomobject]@{ rooms = @() }
    '/api/operations-health' = $health
}
$ledger = [pscustomobject]@{ version=1; jobs=@() }
$failingRoute = $null
Assert-Value (Test-HubIdleForRecovery $engine) $true 'Idle services and unchanged heartbeat'
$responses['/api/android-bridge'].busy = $true
Assert-Value (Test-HubIdleForRecovery $engine) $false 'Active Android request'
$responses['/api/android-bridge'].busy = $false
$responses['/api/live'].rooms = @(@{sessions=@(@{status='waiting'})})
Assert-Value (Test-HubIdleForRecovery $engine) $false 'Live session waiting for the owner'
$responses['/api/live'].rooms = @()
$ledger.jobs = @(@{status='queued'})
Assert-Value (Test-HubIdleForRecovery $engine) $false 'Queued local job'
$ledger.jobs = @()
$recovered = $engine.PSObject.Copy()
$recovered.state = 'running'
$responses['/api/operations-health'] = @{ok=$true; engine=$recovered}
Assert-Value (Test-HubIdleForRecovery $engine) $false 'Heartbeat returned during the checks'
$failingRoute = '/api/operations-health'
Assert-Value (Test-HubIdleForRecovery $engine) $false 'Health check unavailable'

$HubRoot = $PSScriptRoot
$logFolder = $PSScriptRoot
$ProbeOnly = $false
$script:starts = 0
$portOpen = $true
$process = [pscustomobject]@{
    SessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
    ExecutablePath = Join-Path $HubRoot 'runtime\devtunnel.exe'
    CommandLine = 'devtunnel.exe host some-other-tunnel'
}
function Test-Path { param($LiteralPath, $PathType); return $true }
function Get-CimInstance { param($ClassName, $Filter, $ErrorAction); return $process }
function Get-NetTCPConnection {
    param($State, $LocalPort, $ErrorAction)
    if ($LocalPort -eq 39217 -or $portOpen) { return @{ LocalAddress='127.0.0.1'; OwningProcess=876 } }
}
function Start-Process {
    param($FilePath, $ArgumentList, $WindowStyle, $RedirectStandardOutput, $RedirectStandardError)
    if ($FilePath -ne $process.ExecutablePath -or $ArgumentList -join ' ' -ne 'host current-tunnel') { throw 'Wrong tunnel' }
    $script:starts++
}
$config = @{ tunnelId = 'current-tunnel'; key = 'a' * 64 }
Assert-Value (Ensure-GatewayTunnel $config) 'start-requested' 'Recover only the configured tunnel'
$process.CommandLine = 'devtunnel.exe host "current-tunnel"'
Assert-Value (Ensure-GatewayTunnel $config) 'running' 'Reuse the already running tunnel process'
$process.CommandLine = 'devtunnel.exe host current-tunnel-old'
$ProbeOnly = $true
Assert-Value (Ensure-GatewayTunnel $config) 'stopped' 'Probe does not launch a tunnel'
$ProbeOnly = $false
$portOpen = $false
Assert-Value (Ensure-GatewayTunnel $config) 'gateway-starting' 'Wait until the matching local gateway is up'
Assert-Value (Ensure-GatewayTunnel @{ tunnelId='wrong;input'; key=$config.key }) 'invalid-config' 'Reject invalid tunnel arguments'
Assert-Value $starts 1 'No duplicate launch'

Write-Output 'Hub watchdog recovery checks passed.'
