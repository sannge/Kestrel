# CI only: while the Windows install test runs, posts what the runner is doing to a "Windows test probe" check run
# every 15 seconds: the test's last lines, free memory and every process (parent, memory, CPU, command line). The test
# has hung so that the runner lost its whole log; this record is kept by GitHub instead, so a hang names its cause.
param([string]$Log, [string]$Done)
$api = "$env:GITHUB_API_URL/repos/$env:GITHUB_REPOSITORY/check-runs"
$h = @{ Authorization = "Bearer $env:GITHUB_TOKEN"; Accept = 'application/vnd.github+json' }
function Call($method, $url, $body) { try { Invoke-RestMethod $url -Method $method -Headers $h -Body ($body | ConvertTo-Json -Depth 4) } catch { Write-Warning $_ } }
$id = (Call Post $api @{ name = "Windows test probe $env:PROBE_REP"; head_sha = $env:GITHUB_SHA; status = 'in_progress' }).id
$t0 = Get-Date; $timeline = @()
while ($id -and ((Get-Date) - $t0).TotalMinutes -lt 40) {
  $over = Test-Path $Done; $os = Get-CimInstance Win32_OperatingSystem; $ps = Get-CimInstance Win32_Process
  $last = if (Test-Path $Log) { (Get-Content $Log -Tail 3) -join ' | ' }; if (-not $last) { $last = '(no output yet)' }
  $timeline += '{0:mm\:ss}  {1,6:N0} MB free  {2,4} processes  {3}' -f ((Get-Date) - $t0), ($os.FreePhysicalMemory / 1KB), $ps.Count, $last
  $rows = $ps | Sort-Object ProcessId | ForEach-Object {
    $c = "$($_.CommandLine)" -replace '\s+', ' '; if ($c.Length -gt 160) { $c = $c.Substring(0, 160) }
    '{0,6} {1,6} {2,5:N0}MB {3,7:N1}s {4} {5}' -f $_.ProcessId, $_.ParentProcessId, ($_.WorkingSetSize / 1MB), (($_.UserModeTime + $_.KernelModeTime) / 1e7), $_.Name, $c }
  $out = @{ title = $last.Substring(0, [Math]::Min(200, $last.Length)); summary = "``````text`n" + (($timeline | Select-Object -Last 60) -join "`n") + "`n``````"; text = "``````text`npid parent memory cpu name command`n" + ($rows -join "`n") + "`n``````" }
  $body = if ($over) { @{ status = 'completed'; conclusion = 'neutral'; output = $out } } else { @{ output = $out } }
  $null = Call Patch "$api/$id" $body; if ($over) { break }; Start-Sleep 15
}
