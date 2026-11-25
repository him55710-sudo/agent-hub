# Run from the complete agent-hub source folder with Windows PowerShell or PowerShell 7.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$installGate = [Threading.Mutex]::new($false, ('Local\AgentHubInstaller-' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value))
$ownsInstallGate = $false
try {
    try { $ownsInstallGate = $installGate.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $ownsInstallGate = $true }
    if (-not $ownsInstallGate) { throw 'Another Agent Hub installation is running. The current release remains unchanged.' }

$sourceRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$installRoot = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Agent Hub'
$releaseRoot = Join-Path $installRoot 'releases'
$releaseId = [guid]::NewGuid().ToString('N')
$releasePath = Join-Path $releaseRoot $releaseId
$runtimeRoot = Join-Path $installRoot 'runtime'
$nodeFolder = Join-Path $runtimeRoot 'node-v24.22.3-win-x64'
$node = Join-Path $nodeFolder 'node.exe'
$npm = Join-Path $nodeFolder 'npm.cmd'
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$launcher = Join-Path $installRoot 'AgentHub.exe'

if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { throw 'This installer requires Windows x64.' }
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
Push-Location -LiteralPath $releaseDashboard
try {
    $env:Path = "$nodeFolder;$oldPath"
    $env:NEXT_TELEMETRY_DISABLED = '1'
    & $npm ci --prefer-offline --include=dev --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
    & $npm run build
    if ($LASTEXITCODE -ne 0) { throw 'The dashboard build failed.' }
} finally {
    Pop-Location
    $env:Path = $oldPath
    $env:NEXT_TELEMETRY_DISABLED = $oldTelemetry
}

$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$framework = Split-Path $compiler
$reader = Join-Path $releasePath 'scripts/windows/ReadMessengerReplies.exe'
& $compiler /nologo /codepage:65001 /platform:x64 /target:exe "/reference:$framework/WPF/UIAutomationClient.dll" "/reference:$framework/WPF/UIAutomationTypes.dll" "/reference:$framework/WPF/WindowsBase.dll" /reference:System.Web.Extensions.dll "/out:$reader" (Join-Path $PSScriptRoot 'ReadMessengerReplies.cs')
if ($LASTEXITCODE -ne 0) { throw 'The messenger reply reader build failed.' }
$stagedLauncher = Join-Path $releasePath 'AgentHub.exe'
& $compiler /nologo /target:winexe /platform:x64 /codepage:65001 /reference:System.Windows.Forms.dll "/out:$stagedLauncher" (Join-Path $PSScriptRoot 'AgentHubLauncher.cs')
if ($LASTEXITCODE -ne 0) { throw 'The desktop launcher build failed.' }

if (Test-Path -LiteralPath $launcher) {
    $jobDeadline = [DateTime]::UtcNow.AddMinutes(2)
    $waitingForJobs = $false
    while ($true) {
        try {
            $jobState = Invoke-RestMethod 'http://127.0.0.1:39217/api/local-jobs?view=workspace' -TimeoutSec 5
        } catch {
            # PowerShell 5 and 7 wrap connection refusal in different exception types.
            if (-not (Get-NetTCPConnection -LocalPort 39217 -State Listen -ErrorAction SilentlyContinue)) { break }
            throw
        }
        $activeJobs = @($jobState.jobs | Where-Object { $_.status -in 'queued', 'running' })
        $activeLive = @()
        try {
            $liveState = Invoke-RestMethod 'http://127.0.0.1:39217/api/live' -TimeoutSec 5
            $activeLive = @($liveState.rooms | ForEach-Object { $_.sessions } | Where-Object { $_.status -in 'working', 'waiting' })
        } catch {
            if ($_.Exception.Response.StatusCode.value__ -ne 404) { throw }
        }
        $activeAndroid = $false
        try {
            $androidState = Invoke-RestMethod 'http://127.0.0.1:39217/api/android-bridge' -TimeoutSec 30
            if ($androidState.PSObject.Properties.Name -contains 'busy') { $activeAndroid = [bool]$androidState.busy }
            else { $activeAndroid = @($androidState.jobs | Where-Object { $_.state -eq 'sending' }).Count -gt 0 }
        } catch {
            if ($_.Exception.Response.StatusCode.value__ -ne 404) { throw }
        }
        if ($activeJobs.Count -eq 0 -and $activeLive.Count -eq 0 -and -not $activeAndroid) { break }
        if ([DateTime]::UtcNow -ge $jobDeadline) { throw 'Agent Hub still has active jobs. The current release is still running.' }
        if (-not $waitingForJobs) { Write-Output 'Waiting for active Agent Hub jobs before switching releases.' }
        $waitingForJobs = $true
        Start-Sleep -Seconds 1
    }
    $stopped = Start-Process -FilePath $launcher -ArgumentList '--stop' -Wait -PassThru -WindowStyle Hidden
    if ($stopped.ExitCode -ne 0) { throw 'Close Agent Hub before activating a new release.' }
}

Copy-Item -LiteralPath $stagedLauncher -Destination $launcher -Force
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
$activeRelease = Join-Path $installRoot 'active-release.txt'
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
Write-Output "Agent Hub installed. Desktop shortcut: $($shortcut.FullName)"
} finally {
    if ($ownsInstallGate) { $installGate.ReleaseMutex() }
    $installGate.Dispose()
}
