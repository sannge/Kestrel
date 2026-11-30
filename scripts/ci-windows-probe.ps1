# CI only: while the Windows install test runs, posts what the runner is doing to a "Windows test probe" check run
# every 15 seconds: the test's last lines, free memory and every process (parent, memory, CPU, command line). The test
# has hung so that the runner lost its whole log; this record is kept by GitHub instead, so a hang names its cause.
param([string]$Log, [string]$Done)
$api = "$env:GITHUB_API_URL/repos/$env:GITHUB_REPOSITORY/check-runs"
$h = @{ Authorization = "Bearer $env:GITHUB_TOKEN"; Accept = 'application/vnd.github+json' }
function Call($method, $url, $body) { try { Invoke-RestMethod $url -Method $method -TimeoutSec 20 -Headers $h -Body ($body | ConvertTo-Json -Depth 4) } catch { Write-Warning $_ } }
$id = (Call Post $api @{ name = "Windows test probe $env:PROBE_REP"; head_sha = $env:GITHUB_SHA; status = 'in_progress' }).id
$t0 = Get-Date; $timeline = @(); $base = Get-Service | ForEach-Object { "$($_.Name)=$($_.Status)" }
while ($id -and ((Get-Date) - $t0).TotalMinutes -lt 40) {
  $over = Test-Path $Done; $os = Get-CimInstance Win32_OperatingSystem; $ps = Get-CimInstance Win32_Process
  $last = if (Test-Path $Log) { (Get-Content $Log -Tail 3) -join ' | ' }; if (-not $last) { $last = '(no output yet)' }
  # A hang showed the runner going quiet, so each look also records the network and any service that stopped or started.
  $tcp = [Net.Sockets.TcpClient]::new(); $net = try { if ($tcp.ConnectAsync('api.github.com', 443).Wait(3000)) { 'net ok' } else { 'NET DOWN' } } catch { 'NET DOWN' } finally { $tcp.Dispose() }
  $svc = Compare-Object $base (Get-Service | ForEach-Object { "$($_.Name)=$($_.Status)" }) | Where-Object SideIndicator -eq '=>' | ForEach-Object InputObject
  $rm = Get-ChildItem $env:TEMP -Filter 'Setup Log*.txt' -ErrorAction SilentlyContinue | Select-String 'RestartManager|Restart Manager|application|Shutting|Closing' | ForEach-Object { "$($_.Filename): $($_.Line)" }
  $timeline += '{0:mm\:ss}  {1,6:N0} MB free  {2,4} processes  {3}  services changed: {4}  {5}' -f ((Get-Date) - $t0), ($os.FreePhysicalMemory / 1KB), $ps.Count, $net, ($svc -join ' '), $last
  $rows = $ps | Sort-Object ProcessId | ForEach-Object {
    $c = "$($_.CommandLine)" -replace '\s+', ' '; if ($c.Length -gt 160) { $c = $c.Substring(0, 160) }
    '{0,6} {1,6} {2,5:N0}MB {3,7:N1}s {4} {5}' -f $_.ProcessId, $_.ParentProcessId, ($_.WorkingSetSize / 1MB), (($_.UserModeTime + $_.KernelModeTime) / 1e7), $_.Name, $c }
  $out = @{ title = $last.Substring(0, [Math]::Min(200, $last.Length)); summary = "``````text`n" + (($timeline | Select-Object -Last 60) -join "`n") + "`n``````"; text = "``````text`n" + ($rm -join "`n") + "`n`npid parent memory cpu name command`n" + ($rows -join "`n") + "`n``````" }
  $body = if ($over) { @{ status = 'completed'; conclusion = 'neutral'; output = $out } } else { @{ output = $out } }
  $null = Call Patch "$api/$id" $body; if ($over) { break }
  # Wakes as soon as the test ends, so the job's cleanup never stops the probe before its check run is completed.
  for ($i = 0; $i -lt 15 -and -not (Test-Path $Done); $i++) { Start-Sleep 1 }
}
