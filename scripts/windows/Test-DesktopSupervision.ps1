[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$tokens = $null; $parseErrors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'HubSupervisor.ps1'), [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count) { throw ($parseErrors | Out-String) }
$definition = $ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Ensure-DesktopApp'}, $false)
. ([scriptblock]::Create($definition[0].Extent.Text))
$taskHasProcess = $false; $taskWindowVisible = $false; $taskWindowTitle = 'Cue'; $taskLaunches = @(); $ProbeOnly = $false
function Test-DesktopWindow { param($ProcessIds,$Title) return $taskWindowVisible }
function Get-Process { param($Name, $ErrorAction) if ($taskHasProcess) { [pscustomobject]@{SessionId=[Diagnostics.Process]::GetCurrentProcess().SessionId;MainWindowTitle=$taskWindowTitle} } }
function Get-ChildItem { param($LiteralPath,$Filter,[switch]$File,[switch]$Recurse,$ErrorAction) }
function Get-StartApps { param($ErrorAction) [pscustomobject]@{Name='Cue';AppID='ManusAI.CuebyManus_vajzd2mq3s8wj!CueApp'} }
function Start-Process { param($FilePath,$ArgumentList,$WindowStyle) $script:taskLaunches += [pscustomobject]@{file=$FilePath;args=$ArgumentList;style=$WindowStyle} }
$taskHasProcess = $true
if ((Ensure-DesktopApp 'Cue' 'Cue' 'ManusAI.CuebyManus_vajzd2mq3s8wj!CueApp' 'Cue') -ne 'running' -or $taskLaunches.Count) { throw 'A running Cue was restarted.' }
$taskWindowTitle = 'BstPolarisTooltip'
if ((Ensure-DesktopApp 'BlueStacks Desktop' 'HD-Player' '' 'BlueStacks Desktop') -eq 'running' -or $taskLaunches.Count) { throw 'An orphan tooltip was treated as a live Android window.' }
$taskWindowVisible = $true
if ((Ensure-DesktopApp 'BlueStacks Desktop' 'HD-Player' '' 'BlueStacks Desktop') -ne 'running' -or $taskLaunches.Count) { throw 'A real secondary Android window was unnecessarily relaunched.' }
$taskWindowVisible = $false
$taskHasProcess = $false; $ProbeOnly = $true
if ((Ensure-DesktopApp 'Cue' 'Cue' 'ManusAI.CuebyManus_vajzd2mq3s8wj!CueApp') -ne 'stopped' -or $taskLaunches.Count) { throw 'Read-only probe launched an app.' }
$ProbeOnly = $false
if ((Ensure-DesktopApp 'Cue' 'Cue' 'unrecognized!app') -ne 'shortcut-missing' -or $taskLaunches.Count) { throw 'An unrecognized Store identity was launched.' }
if ((Ensure-DesktopApp 'Cue' 'Cue' 'ManusAI.CuebyManus_vajzd2mq3s8wj!CueApp') -ne 'start-requested') { throw 'Known installed Cue was not restored.' }
if ($taskLaunches.Count -ne 1 -or $taskLaunches[0].style -ne 'Hidden' -or $taskLaunches[0].args -ne 'shell:AppsFolder\ManusAI.CuebyManus_vajzd2mq3s8wj!CueApp') { throw 'Unexpected Store launch.' }
Write-Output 'Desktop supervision checks passed without launching an app.'
