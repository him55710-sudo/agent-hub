[CmdletBinding()]
param([string]$ToolRoot = (Join-Path $env:LOCALAPPDATA 'Agent Hub/runtime/android-input-build'))
$ErrorActionPreference = 'Stop'
$ToolRoot = [IO.Path]::GetFullPath($ToolRoot)
New-Item -ItemType Directory -Path $ToolRoot -Force | Out-Null
$sources = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'toolchain.json') -Raw | ConvertFrom-Json
function Get-VerifiedArtifact([string]$Name, [string]$Url, [string]$Algorithm, [string]$Checksum) {
    $path = Join-Path $ToolRoot $Name
    if (-not (Test-Path -LiteralPath $path) -or (Get-FileHash -LiteralPath $path -Algorithm $Algorithm).Hash.ToLower() -ne $Checksum) {
        Invoke-WebRequest -Uri $Url -OutFile $path -TimeoutSec 240
    }
    if ((Get-FileHash -LiteralPath $path -Algorithm $Algorithm).Hash.ToLower() -ne $Checksum) { throw "Checksum mismatch: $Name" }
    return $path
}
$jdkZip = Get-VerifiedArtifact 'jdk.zip' $sources.jdkUrl 'SHA256' $sources.jdkSha256
$sdkZip = Get-VerifiedArtifact 'platform.zip' ('https://dl.google.com/android/repository/' + $sources.platformArchive) 'SHA1' $sources.platformChecksum
$r8 = Get-VerifiedArtifact 'r8.jar' $sources.r8Url 'SHA1' $sources.r8Sha1
$jdk = Join-Path $ToolRoot ('jdk/' + $sources.jdkFolder)
$sdk = Join-Path $ToolRoot ('sdk/' + $sources.sdkFolder)
if (-not (Test-Path -LiteralPath (Join-Path $jdk 'bin/javac.exe'))) { Expand-Archive -LiteralPath $jdkZip -DestinationPath (Join-Path $ToolRoot 'jdk') -Force }
if (-not (Test-Path -LiteralPath (Join-Path $sdk 'android.jar'))) { Expand-Archive -LiteralPath $sdkZip -DestinationPath (Join-Path $ToolRoot 'sdk') -Force }
$stage = Join-Path $ToolRoot ('build-' + [guid]::NewGuid().ToString('N'))
$classes = Join-Path $stage 'classes'
$dex = Join-Path $stage 'dex'
New-Item -ItemType Directory -Path $classes,$dex -Force | Out-Null
try {
    $classpath = (Join-Path $sdk 'android.jar') + ';' + (Join-Path $sdk 'uiautomator.jar')
    & (Join-Path $jdk 'bin/javac.exe') --release 8 -Xlint:-options -encoding UTF-8 -cp $classpath -d $classes (Join-Path $PSScriptRoot 'SetText.java')
    if ($LASTEXITCODE -ne 0) { throw 'Java compilation failed.' }
    & (Join-Path $jdk 'bin/jar.exe') cf (Join-Path $stage 'classes.jar') -C $classes .
    if ($LASTEXITCODE -ne 0) { throw 'Class packaging failed.' }
    & (Join-Path $jdk 'bin/java.exe') -cp $r8 com.android.tools.r8.D8 --min-api 23 --lib (Join-Path $sdk 'android.jar') --classpath (Join-Path $sdk 'uiautomator.jar') --output $dex (Join-Path $stage 'classes.jar')
    if ($LASTEXITCODE -ne 0) { throw 'DEX compilation failed.' }
    $jar = Join-Path $PSScriptRoot 'agenthub-input.jar'
    & (Join-Path $jdk 'bin/jar.exe') cf $jar -C $dex classes.dex
    if ($LASTEXITCODE -ne 0) { throw 'DEX packaging failed.' }
    @{ sha256=(Get-FileHash -LiteralPath $jar -Algorithm SHA256).Hash.ToLower(); sourceSha256=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'SetText.java') -Algorithm SHA256).Hash.ToLower(); className='app.agenthub.input.SetText'; minSdk=23 } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'agenthub-input.json') -Encoding utf8
    Write-Output 'Built the one-shot Android input helper.'
} finally {
    $resolvedStage = [IO.Path]::GetFullPath($stage)
    if (-not $resolvedStage.StartsWith($ToolRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path $resolvedStage -Leaf) -notmatch '^build-[a-f0-9]{32}$') { throw 'Unexpected build cleanup path.' }
    Remove-Item -LiteralPath $resolvedStage -Recurse -Force
}
