[CmdletBinding()]
param(
    [string]$HubRoot = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Agent Hub'),
    [DateTimeOffset]$AsOf = [DateTimeOffset]::UtcNow
)

$ErrorActionPreference = 'Stop'
$roles = @('Cue', 'Pickle', 'Vooy', 'Dot', 'Instinct', 'Poke')
$maxSampleGap = [TimeSpan]::FromMinutes(4)

function Read-Data([string]$Name) {
    $path = Join-Path $HubRoot "data\$Name.json"
    if (Test-Path -LiteralPath $path -PathType Leaf) {
        $value = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
        return $value
    }
}

function Get-SampleState($Record, [DateTimeOffset]$At) {
    if ($Record.state -in 'hub-offline', 'restart-requested' -or $Record.health.engine.state -eq 'stale') {
        return 'unhealthy'
    }
    $health = $Record.health
    if ($health.ok -ne $true -or $health.engine.state -ne 'running' -or
        -not $health.engine.startedAt -or -not $health.engine.lastSuccessfulTick) { return 'unknown' }
    $lag = $At - [DateTimeOffset]$health.engine.lastSuccessfulTick
    if ($lag.TotalSeconds -gt 60 -or $lag.TotalSeconds -lt -5) { return 'unknown' }
    if ($health.telegram.enabled -eq $false -or $health.telegram.groupBound -eq $false -or
        $health.telegram.needsAttention -eq $true) { return 'unhealthy' }
    if ($health.telegram.enabled -eq $true -and $health.telegram.groupBound -eq $true -and
        $health.telegram.needsAttention -eq $false) { return 'healthy' }
    return 'unknown'
}

function Read-Samples([DateTimeOffset]$Start) {
    $folder = Join-Path $HubRoot 'ops\reports'
    for ($day = $Start.UtcDateTime.Date.AddDays(-1); $day -le $AsOf.UtcDateTime.Date; $day = $day.AddDays(1)) {
        $path = Join-Path $folder ('{0:yyyy-MM-dd}.jsonl' -f $day)
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
        foreach ($line in [IO.File]::ReadLines($path)) {
            try {
                $record = $line | ConvertFrom-Json
                if (-not $record.at) { continue }
                $at = [DateTimeOffset]$record.at
                if ($at -lt $Start.Subtract($maxSampleGap) -or $at -gt $AsOf) { continue }
                [pscustomobject]@{ at=$at; state=(Get-SampleState $record $at); engine=$record.health.engine.startedAt }
            } catch { continue }
        }
    }
}

function Match-Completion($Body, $Step) {
    if (-not $Body -or -not $Step.result) { return $false }
    $header = [regex]::Escape("AH-DONE $($Step.id) $($Step.role)")
    $packet = [regex]::Match([string]$Body, "(?m)^$header[ \t]*\r?\n([\s\S]*?)^AH-END[ \t]*\r?$")
    if (-not $packet.Success) { return $false }
    $text = $packet.Groups[1].Value -replace '\r\n', [string][char]10
    $result = $Step.result -replace '\r\n', [string][char]10
    return $text.Trim() -ceq $result.Trim()
}

function Read-CollaborationReceipts([DateTimeOffset]$Start) {
    $android = @{}
    foreach ($job in @(Read-Data 'android-jobs')) { if ($job.id) { $android[$job.id] = $job } }
    $browser = @{}
    foreach ($job in @(Read-Data 'browser-jobs')) { if ($job.id) { $browser[$job.id] = $job } }
    foreach ($run in @(Read-Data 'projects')) {
        if ($run.mode -ne 'connected' -or (-not $run.council -and -not $run.telegramTeam -and
            @($run.turns | Where-Object { @($_.roles).Count -gt 1 }).Count -eq 0)) { continue }
        foreach ($step in $run.stages) {
            if ($step.status -ne 'done' -or $step.role -notin $roles -or -not $step.finished) { continue }
            $receiptAt = $null
            if ($step.browserJobId -and $step.role -in 'Dot', 'Instinct') {
                $job = $browser[$step.browserJobId]
                if ($job.state -eq 'reply' -and $job.role -eq $step.role -and
                    $job.origin.runId -eq $run.id -and $job.origin.stepId -eq $step.id -and
                    $job.reply.direction -eq 'received' -and $job.reply.url -eq $job.target -and
                    $job.reply.messageId -and $job.reply.messageId -eq $step.browserReply.messageId -and
                    (Match-Completion $job.reply.body $step)) { $receiptAt = $job.reply.at }
            } elseif (($step.androidJobId -or $step.androidContextIds) -and $step.role -in 'Cue', 'Pickle', 'Vooy') {
                foreach ($id in (@($step.androidJobId) + @($step.androidContextIds) | Where-Object { $_ })) {
                    $job = $android[$id]
                    if ($job.state -eq 'reply' -and $job.role -eq $step.role -and $job.device -and
                        $job.origin.runId -eq $run.id -and $job.origin.stepId -eq $step.id -and
                        (Match-Completion $job.reply $step)) { $receiptAt = $job.replyAt; break }
                }
            } elseif ($step.role -eq 'Poke') {
                if ($step.notionReply.pageId -and $step.notionReply.pageId -eq $step.pokeNotionPageId -and
                    (Match-Completion $step.notionReply.body $step)) { $receiptAt = $step.notionReply.at }
                elseif ($step.messengerReply.id -and $step.messengerReply.channel -eq 'Telegram' -and
                    (Match-Completion $step.messengerReply.body $step)) { $receiptAt = $step.messengerReply.at }
            }
            if (-not $receiptAt) { continue }
            try { $at = [DateTimeOffset]$receiptAt } catch { continue }
            if ($at -gt $Start -and $at -le $AsOf) {
                [pscustomobject]@{ at=$at; runId=$run.id; stepId=$step.id; title=$run.title; role=$step.role }
            }
        }
    }
}

function Measure-Window([int]$Days, $Samples, $Receipts, $Desk) {
    $start = $AsOf.AddDays(-$Days)
    $healthy = 0.0
    $unhealthy = 0.0
    $streak = 0.0
    $longest = 0.0
    $previous = $null
    foreach ($sample in $Samples) {
        if ($previous -and $sample.at -gt $start) {
            $span = $sample.at - $previous.at
            $from = if ($previous.at -lt $start) { $start } else { $previous.at }
            $seconds = ($sample.at - $from).TotalSeconds
            if ($span -le $maxSampleGap -and $sample.state -eq 'healthy' -and $previous.state -eq 'healthy' -and
                $sample.engine -eq $previous.engine) {
                $healthy += $seconds
                $streak += $seconds
                $longest = [Math]::Max($streak, $longest)
            } else {
                $streak = 0
                if ($span -le $maxSampleGap -and $sample.state -eq 'unhealthy' -and $previous.state -eq 'unhealthy') {
                    $unhealthy += $seconds
                }
            }
        }
        $previous = $sample
    }
    $accepted = @($Receipts | Where-Object at -gt $start | Sort-Object runId,stepId -Unique)
    $byRole = [ordered]@{}
    foreach ($role in $roles) { $byRole[$role] = @($accepted | Where-Object role -eq $role).Count }
    $fullTeam = @($accepted | Group-Object runId | Where-Object {
        @($_.Group.role | Sort-Object -Unique).Count -eq $roles.Count
    } | ForEach-Object { [pscustomobject]@{ id=$_.Name; title=$_.Group[0].title } })
    $imported = @($Desk.scans | Where-Object {
        if (-not $_.imported -or -not $_.day) { return $false }
        try { $noon = [DateTimeOffset]::Parse($_.day + 'T12:00:00+09:00') } catch { return $false }
        return $noon -gt $start -and $noon -le $AsOf
    } | Select-Object -ExpandProperty day -Unique)
    [pscustomobject]@{
        from = $start.ToUniversalTime().ToString('o')
        samples = @($Samples | Where-Object at -gt $start).Count
        observedHealthyMinutes = [Math]::Round($healthy / 60, 1)
        observedUnhealthyMinutes = [Math]::Round($unhealthy / 60, 1)
        unobservedMinutes = [Math]::Round($Days * 1440 - ($healthy + $unhealthy) / 60, 1)
        longestHealthyMinutes = [Math]::Round($longest / 60, 1)
        importedNoonScans = $imported.Count
        verifiedProjectReplies = $byRole
        projectsWithAllSixRoles = $fullTeam
    }
}

$start = $AsOf.AddDays(-30)
$samples = @(Read-Samples $start | Sort-Object at)
$receipts = @(Read-CollaborationReceipts $start)
$desk = Read-Data 'contest-desk'
$latest = $samples | Select-Object -Last 1
[pscustomobject]@{
    checkedAt = $AsOf.ToUniversalTime().ToString('o')
    lastSampleAt = $(if ($latest) { $latest.at.ToUniversalTime().ToString('o') })
    lastSampleState = $(if ($latest) { $latest.state })
    last24Hours = Measure-Window 1 $samples $receipts $desk
    last30Days = Measure-Window 30 $samples $receipts $desk
} | ConvertTo-Json -Depth 6
