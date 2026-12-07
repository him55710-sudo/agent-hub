# Windows PowerShell 5.1 / PowerShell 7. Runs only with this Windows user's rights.
[CmdletBinding()]
param(
    [ValidateSet('Connect','Run','Status','Disconnect')][string]$Action='Connect',
    [string]$StudioUrl='https://autoss-kirio.vercel.app',
    [ValidatePattern('^[a-f0-9]{24}$')][string]$Id,
    [Security.SecureString]$ConnectionCode,
    [string]$DataDirectory=(Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'AUTOSS Studio'),
    [string]$StartupDirectory=([Environment]::GetFolderPath('Startup')),
    [switch]$NoStart
)
$ErrorActionPreference='Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This background runner requires Windows.' }
$dataRoot=[IO.Path]::GetFullPath($DataDirectory)
if (-not [IO.Path]::IsPathRooted($DataDirectory) -or $dataRoot -eq [IO.Path]::GetPathRoot($dataRoot)) { throw 'Choose a dedicated absolute runner folder.' }
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
function Stop-Connection($Config) {
    $pidFile=Join-Path $dataRoot ($Config.id+'.launcher.json')
    if(-not(Test-Path -LiteralPath $pidFile -PathType Leaf)){return}
    $record=Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json
    $process=Get-Process -Id ([int]$record.pid) -ErrorAction SilentlyContinue
    $expected=Join-Path $dataRoot $Config.launcher
    if($process -and $process.Path -eq $expected -and [string]$process.StartTime.ToUniversalTime().Ticks -eq [string]$record.started){
        & (Join-Path $env:WINDIR 'System32/taskkill.exe') /PID $process.Id /T /F | Out-Null
        if($LASTEXITCODE -ne 0){throw 'Could not stop this runner. Close it before reconnecting.'}
    }
}
function Protect-Config([string]$Path) {
    $acl=Get-Acl -LiteralPath $Path
    $acl.SetAccessRuleProtection($true,$false)
    foreach($identity in @($sid,'S-1-5-18')) {
        $rule=[Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($identity),'FullControl','Allow')
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $Path -AclObject $acl
}
function Read-Config([string]$Key) {
    if ($Key -notmatch '^[a-f0-9]{24}$') { throw 'Choose a connection ID from Status.' }
    $path=Join-Path $dataRoot ($Key+'.xml')
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Connection not found. Run Connect first.' }
    $config=Import-Clixml -LiteralPath $path
    if ($config.version -ne 1 -or $config.id -ne $Key -or $config.credential -isnot [Management.Automation.PSCredential] -or $config.launcher -notmatch '^StudioRunnerLauncher-[a-f0-9]{12}\.exe$') { throw 'The connection file is invalid. Connect again with the latest runner kit.' }
    return $config
}
function Broker($Config,[string]$Operation) {
    $uri=[Uri]$Config.studioUrl
    if ($uri.Scheme -ne 'https' -or $uri.UserInfo -or $uri.AbsolutePath -ne '/' -or $uri.Query -or $uri.Fragment) { throw 'Use the Studio HTTPS origin only.' }
    $plain=$Config.credential.GetNetworkCredential().Password
    if ($plain -notmatch '^ast_[A-Za-z0-9_-]{43}$') { throw 'The connection code is invalid.' }
    try {
        return Invoke-RestMethod -Method Post -Uri ($uri.GetLeftPart([UriPartial]::Authority)+'/api/studio/runner') -Headers @{Authorization=('Bearer '+$plain)} -ContentType 'application/json' -Body (@{action=$Operation;protocol=2}|ConvertTo-Json -Compress) -TimeoutSec 20 -MaximumRedirection 0
    } finally { $plain=$null }
}
function Node-Executable {
    $installed=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Agent Hub/runtime/node-v24.22.3-win-x64/node.exe'
    $node=if(Test-Path -LiteralPath $installed -PathType Leaf){$installed}else{(Get-Command node.exe -ErrorAction SilentlyContinue).Source}
    if(-not $node){throw 'Install Agent Hub or Node.js 24 before connecting.'}
    $version=& $node --version
    if($LASTEXITCODE -ne 0 -or $version -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 24){throw 'Node.js 24 or newer is required.'}
    return $node
}
if($Action -eq 'Connect') {
    $origin=[Uri]$StudioUrl
    if($origin.Scheme -ne 'https' -or $origin.UserInfo -or $origin.AbsolutePath -ne '/' -or $origin.Query -or $origin.Fragment){throw 'Use the Studio HTTPS origin only.'}
    $originText=$origin.GetLeftPart([UriPartial]::Authority)
    if(-not $ConnectionCode){$ConnectionCode=Read-Host 'Paste your Studio connection code' -AsSecureString}
    $credential=[Management.Automation.PSCredential]::new('studio-runner',$ConnectionCode)
    $config=[pscustomobject]@{version=1;id='';studioUrl=$originText;credential=$credential;node=(Node-Executable);agent='';name='';driver='';launcher='';shortcut=''}
    try{$info=Broker $config 'connection'}catch{throw 'Studio could not verify this code. Check the site address, connection code and internet access.'}
    if($info.workspaceId -notmatch '^workspace-[a-f0-9]+$' -and $info.workspaceId -notmatch '^[a-f0-9]{16,64}$'){throw 'Download the latest runner kit from Studio before connecting.'}
    if($info.agent -notmatch '^(Cue|Pickle|Vooy|Dot|Instinct|Poke|local-[a-f0-9-]{36})$' -or $info.driver -notin @('hub','ollama')){throw 'Studio returned an invalid connection.'}
    $hash=[Security.Cryptography.SHA256]::Create()
    try{$key=([BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($originText+'/'+$info.workspaceId+'/'+$info.agent)))).Replace('-','').ToLowerInvariant().Substring(0,24)}finally{$hash.Dispose()}
    $config.id=$key;$config.agent=$info.agent;$config.name=$info.name;$config.driver=$info.driver
    $runner=Join-Path $PSScriptRoot 'studio-runner.mjs'
    if(-not(Test-Path -LiteralPath $runner -PathType Leaf)){throw 'Extract the complete runner ZIP before running Connect.'}
    New-Item -ItemType Directory -Path $dataRoot -Force | Out-Null
    $configPath=Join-Path $dataRoot ($key+'.xml')
    if(Test-Path -LiteralPath $configPath -PathType Leaf){Stop-Connection (Read-Config $key)}
    $script=Join-Path $dataRoot 'Manage-StudioRunner.ps1'
    if([IO.Path]::GetFullPath($PSCommandPath) -ne $script){Copy-Item -LiteralPath $PSCommandPath -Destination $script -Force}
    $targetRunner=Join-Path $dataRoot 'studio-runner.mjs'
    if([IO.Path]::GetFullPath($runner) -ne $targetRunner){Copy-Item -LiteralPath $runner -Destination $targetRunner -Force}
    $source=Join-Path $PSScriptRoot 'StudioRunnerLauncher.cs'
    $compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    if(-not(Test-Path -LiteralPath $source -PathType Leaf)){throw 'Extract the complete runner kit, including StudioRunnerLauncher.cs.'}
    $config.launcher='StudioRunnerLauncher-'+(Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant().Substring(0,12)+'.exe'
    $launcher=Join-Path $dataRoot $config.launcher
    $compiled=Join-Path $dataRoot ('StudioRunnerLauncher-'+[guid]::NewGuid().ToString('N')+'.exe')
    & $compiler /nologo /target:winexe /platform:x64 "/out:$compiled" $source
    if($LASTEXITCODE -ne 0){throw 'The Windows background launcher could not be compiled.'}
    if(-not(Test-Path -LiteralPath $launcher)){Move-Item -LiteralPath $compiled -Destination $launcher}else{Remove-Item -LiteralPath $compiled}
    if(-not[IO.Path]::IsPathRooted($StartupDirectory)){throw 'Choose an absolute Windows startup folder.'}
    New-Item -ItemType Directory -Path $StartupDirectory -Force | Out-Null
    $config.shortcut=Join-Path $StartupDirectory ('AUTOSS Studio '+$key+'.lnk')
    $config | Export-Clixml -LiteralPath $configPath -Depth 5
    Protect-Config $configPath
    $shell=New-Object -ComObject WScript.Shell
    $shortcut=$shell.CreateShortcut($config.shortcut)
    $shortcut.TargetPath=$launcher;$shortcut.Arguments=$key;$shortcut.WorkingDirectory=$dataRoot;$shortcut.WindowStyle=7
    $shortcut.Description='Resume this AUTOSS Studio agent after Windows sign-in'
    $shortcut.Save()
    if(-not $NoStart){Start-Process -FilePath $launcher -ArgumentList $key -WorkingDirectory $dataRoot -WindowStyle Hidden}
    Write-Output ('Connected '+$config.name+'. Connection ID: '+$key+'. Starts after Windows sign-in; keep the PC awake.')
    return
}
if($Action -eq 'Status') {
    if(-not(Test-Path -LiteralPath $dataRoot)){Write-Output 'No Studio background connections installed.';return}
    $files=if($Id){@(Get-Item -LiteralPath (Join-Path $dataRoot ($Id+'.xml')))}else{@(Get-ChildItem -LiteralPath $dataRoot -Filter '*.xml' -File)}
    foreach($file in $files){
        $config=Read-Config $file.BaseName
        $statusPath=Join-Path $dataRoot ($config.id+'.status.json')
        $state=if(Test-Path -LiteralPath $statusPath){(Get-Content -LiteralPath $statusPath -Raw | ConvertFrom-Json).state}else{'not-started'}
        $pidFile=Join-Path $dataRoot ($config.id+'.launcher.json')
        if($state -eq 'running'){
            $record=if(Test-Path -LiteralPath $pidFile){Get-Content -LiteralPath $pidFile -Raw|ConvertFrom-Json}else{$null}
            $live=if($record){Get-Process -Id ([int]$record.pid) -ErrorAction SilentlyContinue}else{$null}
            if(-not $live -or $live.Path -ne (Join-Path $dataRoot $config.launcher) -or [string]$live.StartTime.ToUniversalTime().Ticks -ne [string]$record.started){$state='not-running'}
        }
        [pscustomobject]@{Id=$config.id;Agent=$config.name;Studio=$config.studioUrl;StartsAtSignIn=(Test-Path -LiteralPath $config.shortcut);State=$state;Log=(Join-Path $dataRoot ($config.id+'.stderr.log'))}
    }
    return
}
$config=Read-Config $Id
if($Action -eq 'Disconnect') {
    try{Broker $config 'disconnect' | Out-Null}catch{Write-Warning 'Could not revoke the cloud code. Also disconnect this agent in the Studio website.'}
    Stop-Connection $config
    $shortcutPath=[IO.Path]::GetFullPath([string]$config.shortcut)
    if([IO.Path]::GetFileName($shortcutPath) -ne ('AUTOSS Studio '+$Id+'.lnk')){throw 'The startup shortcut path is invalid.'}
    if(Test-Path -LiteralPath $shortcutPath){Remove-Item -LiteralPath $shortcutPath}
    Remove-Item -LiteralPath (Join-Path $dataRoot ($Id+'.xml'))
    Write-Output ('Stopped and removed local connection '+$Id)
    return
}
$gate=[Threading.Mutex]::new($false,('Local\AutossStudioRunner-'+$sid+'-'+$Id))
$owns=$false
try{
    try{$owns=$gate.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owns=$true}
    if(-not $owns){return}
    $env:AUTOSS_STUDIO_URL=$config.studioUrl
    $env:AUTOSS_STUDIO_RUNNER_DRIVER=$config.driver
    $env:AUTOSS_STUDIO_RUNNER_TOKEN=$config.credential.GetNetworkCredential().Password
    $out=Join-Path $dataRoot ($Id+'.stdout.log');$err=Join-Path $dataRoot ($Id+'.stderr.log')
    foreach($path in @($out,$err)){if((Test-Path -LiteralPath $path) -and (Get-Item -LiteralPath $path).Length -gt 1MB){[IO.File]::WriteAllText($path,'')}}
    $status=Join-Path $dataRoot ($Id+'.status.json')
    @{state='running';at=[DateTimeOffset]::UtcNow.ToString('o')}|ConvertTo-Json|Set-Content -LiteralPath $status -Encoding UTF8
    $process=Start-Process -FilePath $config.node -ArgumentList ('"'+(Join-Path $dataRoot 'studio-runner.mjs')+'"') -WorkingDirectory $dataRoot -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
    @{state=if($process.ExitCode -eq 0){'stopped'}elseif($process.ExitCode -eq 78){'reconnect-or-update-required'}else{'restarting'};exitCode=$process.ExitCode;at=[DateTimeOffset]::UtcNow.ToString('o')}|ConvertTo-Json|Set-Content -LiteralPath $status -Encoding UTF8
    if($process.ExitCode -notin @(0,78)){throw 'The runner exited unexpectedly. The background launcher will retry.'}
}finally{
    Remove-Item Env:AUTOSS_STUDIO_RUNNER_TOKEN -ErrorAction SilentlyContinue
    if($owns){$gate.ReleaseMutex()};$gate.Dispose()
}
