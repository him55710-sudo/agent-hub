$ErrorActionPreference = 'Stop'
$taskTempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$taskTemp = Join-Path $taskTempRoot ('autoss-launch-environment-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $taskTemp | Out-Null
try {
    $assemblyFile = Join-Path $taskTemp 'LauncherTest.dll'
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    & $compiler /nologo /target:library /platform:x64 /reference:System.Windows.Forms.dll "/out:$assemblyFile" (Join-Path $PSScriptRoot 'AgentHubLauncher.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Launcher test compilation failed.' }
    $assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes($assemblyFile))
    $method = $assembly.GetType('AgentHubLauncher').GetMethod('ConfigureServerEnvironment', [Reflection.BindingFlags]'NonPublic,Static')
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.UseShellExecute = $false
    $start.EnvironmentVariables['AGENT_HUB_OFFLINE_PREVIEW'] = '1'
    $start.EnvironmentVariables['NODE_OPTIONS'] = '--fixture-test'
    $start.EnvironmentVariables['AUTOSS_TEST_UNRELATED'] = 'preserved'
    $method.Invoke($null, @($start))
    if ($start.EnvironmentVariables.ContainsKey('AGENT_HUB_OFFLINE_PREVIEW') -or $start.EnvironmentVariables.ContainsKey('NODE_OPTIONS')) {
        throw 'Build-only environment escaped into the installed server.'
    }
    if ($start.EnvironmentVariables['AGENT_HUB_LOCAL_PORT'] -ne '39217' -or
        $start.EnvironmentVariables['NEXT_TELEMETRY_DISABLED'] -ne '1' -or
        $start.EnvironmentVariables['AUTOSS_TEST_UNRELATED'] -ne 'preserved') { throw 'Server environment was not preserved correctly.' }
    Write-Output 'Launcher environment isolation passed.'
} finally {
    $resolvedTaskTemp = [IO.Path]::GetFullPath($taskTemp)
    if (-not $resolvedTaskTemp.StartsWith($taskTempRoot, [StringComparison]::OrdinalIgnoreCase) -or
        [IO.Path]::GetFileName($resolvedTaskTemp) -notlike 'autoss-launch-environment-*') { throw 'Unexpected test directory.' }
    Remove-Item -LiteralPath $resolvedTaskTemp -Recurse -Force
}
