[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [Parameter(Mandatory)][string]$Archive,
    [Parameter(Mandatory)][ValidatePattern('^[0-9.]+$')][string]$VmAddress,
    [Parameter(Mandatory)][string]$IdentityFile,
    [Parameter(Mandatory)][string]$KnownHostsFile,
    [ValidatePattern('^[a-z_][a-z0-9_-]{0,31}$')][string]$VmUser = 'ubuntu'
)
$ErrorActionPreference = 'Stop'
$parsedAddress = $null
if (-not [Net.IPAddress]::TryParse($VmAddress, [ref]$parsedAddress) -or
    $parsedAddress.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork -or $VmUser -eq 'root') {
    throw 'Use the approved VM IPv4 address and a non-root Ubuntu login user.'
}
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
$identityPath = (Resolve-Path -LiteralPath $IdentityFile).Path
$knownHostsPath = (Resolve-Path -LiteralPath $KnownHostsFile).Path
$archiveName = [IO.Path]::GetFileName($archivePath)
if ($archiveName -notmatch '^[a-zA-Z0-9][a-zA-Z0-9._-]*\.tar\.gz$') {
    throw 'Use the generated release archive name without shell characters.'
}
$expected = ((Get-Content -LiteralPath ($archivePath + '.sha256') -Raw).Trim() -split '\s+')[0]
# Windows PowerShell 5.1's Get-FileHash path resolution inherits -WhatIf.
# Read-only validation must also run during a deployment preview.
$stream = [IO.File]::OpenRead($archivePath)
$hasher = [Security.Cryptography.SHA256]::Create()
try { $actual = [BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-', '') }
finally { $hasher.Dispose(); $stream.Dispose() }
if ($expected -notmatch '^[a-fA-F0-9]{64}$' -or $actual -ne $expected) {
    throw 'The release archive does not match its SHA-256 sidecar.'
}
$ssh = (Get-Command ssh.exe -ErrorAction Stop).Source
$scp = (Get-Command scp.exe -ErrorAction Stop).Source
$remote = $VmUser + '@' + $VmAddress
$options = @('-i', $identityPath, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', ('UserKnownHostsFile="' + $knownHostsPath.Replace('\', '/') + '"'), '-o', 'ConnectTimeout=15')
function Invoke-OracleTool {
    param([string]$Executable, [string[]]$Arguments, [string]$FailureMessage, [string]$InputText)
    # Launch the exact executable directly, even when the caller has a custom
    # PATHEXT. Quote argv for Windows PowerShell 5.1/.NET Framework as well as 7.
    $quoted = foreach ($argument in $Arguments) {
        $escaped = [regex]::Replace($argument, '(\\*)"', '$1$1\"')
        $escaped = [regex]::Replace($escaped, '(\\+)$', '$1$1')
        '"' + $escaped + '"'
    }
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $Executable
    $start.Arguments = $quoted -join ' '
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $native = New-Object Diagnostics.Process
    $native.StartInfo = $start
    try {
        [void]$native.Start()
        # OpenSSH on Windows needs valid standard handles in a hidden process.
        # Drain both output streams concurrently so a long install cannot fill
        # a pipe and deadlock while its progress is being displayed.
        $outputCopy = $native.StandardOutput.BaseStream.CopyToAsync([Console]::OpenStandardOutput())
        $errorCopy = $native.StandardError.BaseStream.CopyToAsync([Console]::OpenStandardError())
        if ($PSBoundParameters.ContainsKey('InputText')) {
            $bytes = [Text.Encoding]::UTF8.GetBytes($InputText.Replace("`r", '') + "`n")
            $native.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
        }
        $native.StandardInput.Close()
        $native.WaitForExit()
        [void]$outputCopy.GetAwaiter().GetResult()
        [void]$errorCopy.GetAwaiter().GetResult()
        if ($native.ExitCode -ne 0) { throw $FailureMessage }
    } finally { $native.Dispose() }
}
if (-not $PSCmdlet.ShouldProcess($remote, 'Upload verified source and prepare a fresh ARM64 VM without moving state or starting the bot')) { return }
# Do not overwrite a live installation or another operator's upload.
Invoke-OracleTool $ssh ($options + @($remote, ('test ! -e /opt/agent-hub && test ! -e ' + $archiveName))) `
    'Destination is not fresh or SSH host verification failed. Nothing was replaced.'
Invoke-OracleTool $scp ($options + @($archivePath, ($remote + ':' + $archiveName))) `
    'Release upload failed. The PC worker remains unchanged.'
$prepare = @'
set -Eeuo pipefail
archive=$1
expected=$2
printf '%s  %s\n' "$expected" "$archive" | sha256sum --check --strict -
[[ ! -e /opt/agent-hub ]] || { printf '%s\n' 'Destination changed; review it before installing.' >&2; exit 1; }
sudo install -d -o "$(id -un)" -g "$(id -gn)" -m 0755 /opt/agent-hub
tar -xzf "$archive" -C /opt/agent-hub
sudo bash /opt/agent-hub/scripts/linux/Prepare-OracleVM.sh
'@
Invoke-OracleTool $ssh ($options + @($remote, 'bash', '-s', '--', $archiveName, $expected)) `
    'VM preparation needs review. No PC state or credentials were transferred.' -InputText $prepare
Write-Host 'VM prepared. Complete server-side logins and verified single-sender state transfer before enabling the bot.'
