# Run from the complete agent-hub source folder with Windows PowerShell or PowerShell 7.
[CmdletBinding()]
param(
    [ValidatePattern('^[a-fA-F0-9]{32}$')]
    [string]$UseBuiltRelease,
    [ValidatePattern('^[a-fA-F0-9]{32}$')]
    [string]$ExpectedActiveRelease,
    [string]$VerificationLease,
    [ValidateRange(2, 15)]
    [int]$DrainTimeoutMinutes = 2,
    [switch]$Portable,
    [string]$TeamEmail,
    [string]$CueEmail,
    [string]$InstinctEmail
)

$ErrorActionPreference = 'Stop'
$installGate = [Threading.Mutex]::new($false, ('Local\AgentHubInstaller-' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value))
$ownsInstallGate = $false
try {
    try { $ownsInstallGate = $installGate.WaitOne([TimeSpan]::FromSeconds(12)) }
    catch [Threading.AbandonedMutexException] { $ownsInstallGate = $true }
    if (-not $ownsInstallGate) { throw 'Another Agent Hub installation is running. The current release remains unchanged.' }

$sourceRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$installRoot = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Agent Hub'
$activeRelease = Join-Path $installRoot 'active-release.txt'
function Assert-ExpectedRelease {
    $verificationFile = Join-Path $installRoot 'data/automation-verification-lease.json'
    if (Test-Path -LiteralPath $verificationFile) {
        $verification = Get-Content -LiteralPath $verificationFile -Raw | ConvertFrom-Json
        if ([DateTimeOffset]::Parse($verification.expiresAt) -gt [DateTimeOffset]::UtcNow -and
            $verification.id -ne $VerificationLease) {
            throw 'An authorized automation verification is running. Wait for its lease to expire or finish before replacing the runtime.'
        }
    }
    if ($ExpectedActiveRelease -and ((-not (Test-Path -LiteralPath $activeRelease -PathType Leaf)) -or
            (Get-Content -LiteralPath $activeRelease -Raw).Trim() -ne $ExpectedActiveRelease)) {
        throw 'The running release changed before activation. The current release remains active.'
    }
}
Assert-ExpectedRelease
$releaseRoot = Join-Path $installRoot 'releases'
$releaseId = if ($UseBuiltRelease) { $UseBuiltRelease.ToLowerInvariant() } else { [guid]::NewGuid().ToString('N') }
$releasePath = Join-Path $releaseRoot $releaseId
$runtimeRoot = Join-Path $installRoot 'runtime'
$nodeFolder = Join-Path $runtimeRoot 'node-v24.22.3-win-x64'
$node = Join-Path $nodeFolder 'node.exe'
$npm = Join-Path $nodeFolder 'npm.cmd'
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$launcher = Join-Path $installRoot 'AgentHub.exe'
$stagedLauncher = Join-Path $releasePath 'AgentHub.exe'
$profileFile = Join-Path $installRoot 'install-profile.json'
$stagedProfile = Join-Path $releasePath 'install-profile.json'
$profile = @{ portable = -not (Test-Path -LiteralPath $launcher); team = ''; cue = ''; instinct = '' }
$profileInput = if ($UseBuiltRelease -and (Test-Path -LiteralPath $stagedProfile)) { $stagedProfile } else { $profileFile }
if (Test-Path -LiteralPath $profileInput) {
    $stored = Get-Content -LiteralPath $profileInput -Raw | ConvertFrom-Json
    $profile = @{ portable = [bool]$stored.portable; team = $stored.team; cue = $stored.cue; instinct = $stored.instinct }
}
if ($UseBuiltRelease -and ($Portable.IsPresent -or $PSBoundParameters.ContainsKey('TeamEmail') -or
        $PSBoundParameters.ContainsKey('CueEmail') -or $PSBoundParameters.ContainsKey('InstinctEmail'))) {
    throw 'Build a new release when changing the local account profile.'
}
if ($Portable.IsPresent) { $profile.portable = $true }
foreach ($pair in @(@('TeamEmail', 'team'), @('CueEmail', 'cue'), @('InstinctEmail', 'instinct'))) {
    if (-not $PSBoundParameters.ContainsKey($pair[0])) { continue }
    $address = ([string]$PSBoundParameters[$pair[0]]).Trim().ToLowerInvariant()
    if ($address -and $address -notmatch '^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]{2,}$') { throw "Invalid email address in $($pair[0])." }
    $profile.portable = $true
    $profile[$pair[1]] = $address
}

if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { throw 'This installer requires Windows x64.' }
if ($UseBuiltRelease) {
    $required = @($node, $stagedLauncher) + @(
        'dashboard/.next/BUILD_ID', 'dashboard/node_modules/next/dist/bin/next',
        'scripts/windows/ReadMessengerReplies.exe', 'scripts/windows/CueDesktopBridge.exe', 'WINDOWS.md', 'browser-extension/dom.js'
    ).ForEach({ Join-Path $releasePath $_ })
    foreach ($path in $required) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'The requested release is not fully built. The current release remains active.' }
    }
} else {
New-Item -ItemType Directory -Path $releasePath,$runtimeRoot,$desktop -Force | Out-Null

if (-not ((Test-Path -LiteralPath $node) -and (Test-Path -LiteralPath $npm))) {
    $archive = Join-Path ([IO.Path]::GetTempPath()) "AgentHub-Node-$releaseId.zip"
    try {
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/v24.22.3/node-v24.22.3-win-x64.zip' -OutFile $archive -TimeoutSec 90
        $checksum = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
        if ($checksum -ne 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f') {
            throw 'The Node.js archive failed its SHA-256 check.'
        }
        Expand-Archive -LiteralPath $archive -DestinationPath $runtimeRoot -Force
    } finally {
        if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive }
    }
}

foreach ($entry in 'bots','contests','docs','scripts','browser-extension','README.md','SETUP.md','WINDOWS.md','.gitignore') {
    Copy-Item -LiteralPath (Join-Path $sourceRoot $entry) -Destination $releasePath -Recurse
}
$sourceDashboard = Join-Path $sourceRoot 'dashboard'
$releaseDashboard = Join-Path $releasePath 'dashboard'
New-Item -ItemType Directory -Path $releaseDashboard | Out-Null
foreach ($entry in 'src','public','package.json','package-lock.json','next.config.mjs','next-env.d.ts','tsconfig.json','tailwind.config.ts','postcss.config.mjs','README.md','.env.example','.gitignore') {
    Copy-Item -LiteralPath (Join-Path $sourceDashboard $entry) -Destination $releaseDashboard -Recurse
}

$oldPath = $env:Path
$oldTelemetry = $env:NEXT_TELEMETRY_DISABLED
$oldPreview = $env:AGENT_HUB_OFFLINE_PREVIEW
$buildProfile = @{
    NEXT_PUBLIC_AUTOSS_PORTABLE = if ($profile.portable) { '1' } else { '0' }
    NEXT_PUBLIC_AUTOSS_TEAM_EMAIL = $profile.team
    NEXT_PUBLIC_AUTOSS_CUE_EMAIL = $profile.cue
    NEXT_PUBLIC_AUTOSS_INSTINCT_EMAIL = $profile.instinct
}
$previousProfile = @{}
Push-Location -LiteralPath $releaseDashboard
try {
    $env:Path = "$nodeFolder;$oldPath"
    $env:NEXT_TELEMETRY_DISABLED = '1'
    $env:AGENT_HUB_OFFLINE_PREVIEW = '1'
    foreach ($name in $buildProfile.Keys) {
        $previousProfile[$name] = [Environment]::GetEnvironmentVariable($name)
        [Environment]::SetEnvironmentVariable($name, $buildProfile[$name])
    }
    & $npm ci --prefer-offline --include=dev --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
    & $npm run build
    if ($LASTEXITCODE -ne 0) { throw 'The dashboard build failed.' }
} finally {
    Pop-Location
    $env:Path = $oldPath
    $env:NEXT_TELEMETRY_DISABLED = $oldTelemetry
    $env:AGENT_HUB_OFFLINE_PREVIEW = $oldPreview
    foreach ($name in $previousProfile.Keys) { [Environment]::SetEnvironmentVariable($name, $previousProfile[$name]) }
}
[IO.File]::WriteAllText($stagedProfile, ($profile | ConvertTo-Json -Compress))

$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$framework = Split-Path $compiler
$reader = Join-Path $releasePath 'scripts/windows/ReadMessengerReplies.exe'
& $compiler /nologo /codepage:65001 /platform:x64 /target:exe "/reference:$framework/WPF/UIAutomationClient.dll" "/reference:$framework/WPF/UIAutomationTypes.dll" "/reference:$framework/WPF/WindowsBase.dll" /reference:System.Web.Extensions.dll "/out:$reader" (Join-Path $PSScriptRoot 'ReadMessengerReplies.cs')
if ($LASTEXITCODE -ne 0) { throw 'The messenger reply reader build failed.' }
$cueDesktop = Join-Path $releasePath 'scripts/windows/CueDesktopBridge.exe'
& $compiler /nologo /codepage:65001 /platform:x64 /target:exe "/reference:$framework/WPF/UIAutomationClient.dll" "/reference:$framework/WPF/UIAutomationTypes.dll" "/reference:$framework/WPF/WindowsBase.dll" /reference:System.Web.Extensions.dll "/out:$cueDesktop" (Join-Path $PSScriptRoot 'CueDesktopBridge.cs')
if ($LASTEXITCODE -ne 0) { throw 'The Cue desktop bridge build failed.' }
& $compiler /nologo /target:winexe /platform:x64 /codepage:65001 /reference:System.Windows.Forms.dll "/out:$stagedLauncher" (Join-Path $PSScriptRoot 'AgentHubLauncher.cs')
if ($LASTEXITCODE -ne 0) { throw 'The desktop launcher build failed.' }
}

$wasServing = $false
if (Test-Path -LiteralPath $launcher) {
    $jobDeadline = [DateTime]::UtcNow.AddMinutes($DrainTimeoutMinutes)
    $waitingForJobs = $false
    while ($true) {
        try {
            $jobState = Invoke-RestMethod 'http://127.0.0.1:39217/api/local-jobs?view=workspace' -TimeoutSec 30
        } catch {
            # PowerShell 5 and 7 wrap connection refusal in different exception types.
            if (-not (Get-NetTCPConnection -LocalPort 39217 -State Listen -ErrorAction SilentlyContinue)) { break }
            throw
        }
        $wasServing = $true
        $activeJobs = @($jobState.jobs | Where-Object { $_.status -in 'queued', 'running' })
        $activeLive = @()
        try {
            $liveState = Invoke-RestMethod 'http://127.0.0.1:39217/api/live' -TimeoutSec 30
            $activeLive = @($liveState.rooms | ForEach-Object { $_.sessions } | Where-Object { $_.status -in 'working', 'waiting' })
        } catch {
            if ($_.Exception.Response.StatusCode.value__ -ne 404) { throw }
        }
        $activeAndroid = $false
        try {
            # Older releases answer this request with a series of ADB probes.
            $androidState = Invoke-RestMethod 'http://127.0.0.1:39217/api/android-bridge?view=drain' -TimeoutSec 90
            if ($androidState.PSObject.Properties.Name -contains 'busy') { $activeAndroid = [bool]$androidState.busy }
            else { $activeAndroid = @($androidState.jobs | Where-Object { $_.state -eq 'sending' }).Count -gt 0 }
        } catch {
            if ($_.Exception.Response.StatusCode.value__ -ne 404) { throw }
        }
        $activeRemote = $false
        try {
            $remoteState = Invoke-RestMethod 'http://127.0.0.1:39217/api/remote-link' -TimeoutSec 10
            $activeRemote = [bool]$remoteState.busy
        } catch {
            if ($_.Exception.Response.StatusCode.value__ -ne 404) { throw }
        }
        if ($activeJobs.Count -eq 0 -and $activeLive.Count -eq 0 -and -not $activeAndroid -and -not $activeRemote) { break }
        if ([DateTime]::UtcNow -ge $jobDeadline) { throw 'Agent Hub still has active jobs. The current release is still running.' }
        if (-not $waitingForJobs) { Write-Output 'Waiting for active Agent Hub jobs before switching releases.' }
        $waitingForJobs = $true
        Start-Sleep -Seconds 1
    }
    Assert-ExpectedRelease
    $stopped = Start-Process -FilePath $launcher -ArgumentList '--stop' -Wait -PassThru -WindowStyle Hidden
    if ($stopped.ExitCode -ne 0) { throw 'Close Agent Hub before activating a new release.' }
}

Copy-Item -LiteralPath $stagedLauncher -Destination $launcher -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'KirioTelegram.mjs') -Destination $installRoot -Force
$whatsappMcp = Join-Path $releasePath 'scripts/windows/InstinctWhatsApp.mjs'
if (Test-Path -LiteralPath $whatsappMcp -PathType Leaf) {
    Copy-Item -LiteralPath $whatsappMcp -Destination $installRoot -Force
}
Copy-Item -LiteralPath (Join-Path $releasePath 'WINDOWS.md') -Destination $installRoot -Force
$browserExtension = Join-Path $releasePath 'browser-extension'
if (Test-Path -LiteralPath $browserExtension) {
    $installedExtension = Join-Path $installRoot 'browser-extension'
    New-Item -ItemType Directory -Path $installedExtension -Force | Out-Null
    Get-ChildItem -LiteralPath $browserExtension -File | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $installedExtension -Force
    }
}
New-Item -ItemType Directory -Path (Join-Path $installRoot 'data') -Force | Out-Null
$newPointer = Join-Path $installRoot "$releaseId.txt"
[IO.File]::WriteAllText($newPointer, $releaseId)
if (Test-Path -LiteralPath $activeRelease) {
    for ($pointerAttempt = 0; $pointerAttempt -lt 20; $pointerAttempt++) {
        try {
            [IO.File]::Replace($newPointer, $activeRelease, (Join-Path $installRoot 'previous-release.txt'))
            break
        } catch {
            $cause = $_.Exception.GetBaseException()
            if ($cause -isnot [IO.IOException] -or ($cause.HResult -band 65535) -notin 32,33 -or $pointerAttempt -eq 19) { throw }
            Start-Sleep -Milliseconds 150
        }
    }
} else {
    [IO.File]::Move($newPointer, $activeRelease)
}

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path $desktop 'Agent Hub.lnk'))
$shortcut.TargetPath = $launcher
$shortcut.WorkingDirectory = $installRoot
$shortcut.IconLocation = (Join-Path $env:WINDIR 'System32/imageres.dll') + ',14'
$shortcut.Description = 'Agent Hub'
$shortcut.Save()
$startupFolder = [Environment]::GetFolderPath('Startup')
$resume = $shell.CreateShortcut((Join-Path $startupFolder 'Agent Hub Resume.lnk'))
$resume.TargetPath = $launcher
$resume.Arguments = '--background'
$resume.WorkingDirectory = $installRoot
$resume.Description = 'Resume authorized Agent Hub projects after Windows sign-in'
$resume.Save()
[IO.File]::WriteAllText($profileFile, ($profile | ConvertTo-Json -Compress))
if ($wasServing) {
    Start-Process -FilePath $launcher -ArgumentList '--background' -WorkingDirectory $installRoot -WindowStyle Hidden
}
try { & (Join-Path $PSScriptRoot 'Install-HubSupervision.ps1') }
catch { Write-Warning ('Agent Hub is installed, but the watchdog could not be registered. ' + $_.Exception.Message) }
Write-Output "Agent Hub installed. Desktop shortcut: $($shortcut.FullName)"
} finally {
    if ($ownsInstallGate) { $installGate.ReleaseMutex() }
    $installGate.Dispose()
}
