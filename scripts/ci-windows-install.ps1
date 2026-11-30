# CI only (package job, Windows): install the freshly built Kestrel-Setup.exe, launch it, update it over a running
# copy, let it update itself, then uninstall it. Run under a watchdog in ci.yml, which lists what is still running
# if this stalls, so a stall leaves a log.
$ErrorActionPreference = 'Stop'
$t0 = Get-Date; function Note($what) { Write-Host ('[{0:mm\:ss}] {1}' -f ((Get-Date) - $t0), $what) }
$dir = "$env:LOCALAPPDATA\Programs\Kestrel"; $lnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'Kestrel.lnk'
# Waits for the setup program itself, not for what it starts (Start-Process -Wait waits for those too, and once
# hung the whole job until the 30-minute limit), and gives up after 5 minutes naming what was still running.
function Setup($exe) {
  $p = Start-Process $exe -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -PassThru; $null = $p.Handle # keeps ExitCode readable
  if (-not $p.WaitForExit(300000)) { Get-Process | Where-Object Path -like "$dir*" | Format-Table Id, Path; throw "$exe did not finish in 5 minutes" }
  $p.WaitForExit(); $p.ExitCode
}
Note 'install'; if (Setup dist\Kestrel-Setup.exe) { throw 'install failed' }
if (-not (Test-Path $lnk) -or -not (Test-Path "$dir\node.exe")) { throw 'not installed' }
Note 'launch'; Start-Process $lnk
node scripts/smoke-launch.ts; if ($LASTEXITCODE) { throw 'smoke failed' }
# An update installs over a running copy.
$running = { Get-Process node -ErrorAction SilentlyContinue | Where-Object Path -eq "$dir\node.exe" }
Start-Process $lnk; for ($i = 0; ($i -lt 60) -and -not (& $running); $i++) { Start-Sleep 1 }
if (-not (& $running)) { throw 'relaunch failed' }
Note 'update over a running copy'; $u = Setup dist\Kestrel-Setup.exe
if ($u -or -not (Test-Path "$dir\node.exe")) { throw "update over a running copy failed ($u)" }
# Kestrel updates itself: the running copy hands the setup to its updater, quits, and comes back in the background.
Note 'self-update'; Start-Process $lnk; for ($i = 0; ($i -lt 60) -and -not (& $running); $i++) { Start-Sleep 1 }
node scripts/check-update.ts dist\Kestrel-Setup.exe; if ($LASTEXITCODE) { throw 'self-update failed' }
Note 'uninstall'; $null = Setup "$dir\unins000.exe"
for ($i = 0; ($i -lt 60) -and (Test-Path "$dir\node.exe"); $i++) { Start-Sleep 1 }
if ((Test-Path $lnk) -or (Test-Path "$dir\node.exe")) { throw 'uninstall left files' }
