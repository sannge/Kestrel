# Kestrel for Windows. Installs to %LOCALAPPDATA%\Programs\Kestrel, adds Kestrel to the Start menu and Desktop,
# and lists it in Settings > Apps so it can be removed from there. No admin rights needed.
#   Install or update:  irm https://raw.githubusercontent.com/sannge/Kestrel/main/install/install.ps1 | iex
#   Uninstall:          & ([scriptblock]::Create((irm https://raw.githubusercontent.com/sannge/Kestrel/main/install/install.ps1))) -Uninstall
#   Build for the .exe: .\install\install.ps1 -Package DIR   (DIR\Kestrel with its own Node, nothing installed; see kestrel.iss)
param([switch]$Uninstall, [string]$Package)
& {
  $ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $Dir = if ($Package) { Join-Path $Package 'Kestrel' } else { Join-Path $env:LOCALAPPDATA 'Programs\Kestrel' }
  $Data = Join-Path $env:APPDATA 'Kestrel'
  $Links = @((Join-Path ([Environment]::GetFolderPath('Programs')) 'Kestrel.lnk'), (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Kestrel.lnk'))
  $Reg = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Kestrel'; $Exe = "${Reg}_is1" # Kestrel-Setup.exe's entry

  function Stop-Kestrel { # only the Kestrel that wrote instance.json, never an unrelated process that reused its pid
    $f = Join-Path $Data 'instance.json'
    if (-not (Test-Path $f)) { return }
    $id = (Get-Content $f -Raw | ConvertFrom-Json).pid
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
    if ($p -and $p.CommandLine -match 'kestrel') { Stop-Process -Id $id -Force; Start-Sleep -Seconds 1 }
    Get-Process kestrel-helper -ErrorAction SilentlyContinue | Where-Object Path -like "$Dir*" | Stop-Process -Force # it ends by itself once Kestrel has; this is in case it hasn't yet
  }

  if ($Uninstall) {
    Stop-Kestrel
    $Links | Where-Object { Test-Path $_ } | Remove-Item -Force
    if (Test-Path $Dir) { Remove-Item $Dir -Recurse -Force }
    if (Test-Path $Reg) { Remove-Item $Reg -Force }
    Remove-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name Kestrel -ErrorAction SilentlyContinue # open at login
    Write-Host "Kestrel is removed. Your settings and history are still in $Data; delete that folder to remove them too."
    return
  }

  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if ($node) { & $node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)' }
  if (-not $node -or $LASTEXITCODE -ne 0) { throw 'Kestrel needs Node.js 22.18 or newer. Install the LTS from https://nodejs.org, then run this again.' }

  $stage = Join-Path $env:TEMP "kestrel-$([guid]::NewGuid())"; $new = "$Dir.new"
  try {
    Write-Host 'Downloading Kestrel...'
    $zip = if ($env:KESTREL_ARCHIVE) { $env:KESTREL_ARCHIVE } else { $z = "$stage.zip"; Invoke-WebRequest "https://codeload.github.com/sannge/Kestrel/zip/$(if ($env:KESTREL_REF) { $env:KESTREL_REF } else { 'main' })" -OutFile $z -UseBasicParsing; $z }
    Expand-Archive $zip -DestinationPath $stage
    if (Test-Path $new) { Remove-Item $new -Recurse -Force }
    New-Item (Split-Path $Dir) -ItemType Directory -Force | Out-Null
    Move-Item (Get-ChildItem $stage -Directory | Select-Object -First 1).FullName $new
    Write-Host 'Installing (a few minutes the first time)...'
    Push-Location $new
    try {
      & npm ci --omit=dev --no-audit --no-fund --loglevel=error; if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
      & $node --disable-warning=ExperimentalWarning scripts\prune-native.ts; if ($LASTEXITCODE -ne 0) { throw 'Pruning failed.' }
      & powershell -NoProfile -ExecutionPolicy Bypass -File native\win\build.ps1
    } finally { Pop-Location }
    if (-not $Package) { Stop-Kestrel }
    if (Test-Path $Dir) { Remove-Item $Dir -Recurse -Force }
    Rename-Item $new (Split-Path $Dir -Leaf)
  } finally {
    Remove-Item $stage, "$stage.zip" -Recurse -Force -ErrorAction SilentlyContinue
  }

  if ($Package) { Copy-Item $node "$Dir\node.exe"; Write-Host "Built $Dir"; return }

  # node.exe is a console program: start it minimized; it hands off to a hidden background copy and exits at once.
  $ws = New-Object -ComObject WScript.Shell
  foreach ($l in $Links) {
    $s = $ws.CreateShortcut($l)
    $s.TargetPath = $node; $s.Arguments = "--disable-warning=ExperimentalWarning `"$Dir\bin\kestrel.mjs`" launch"
    $s.WorkingDirectory = $env:USERPROFILE; $s.IconLocation = "$Dir\assets\kestrel.ico"; $s.WindowStyle = 7; $s.Description = 'Kestrel'; $s.Save()
  }
  $version = (Get-Content "$Dir\package.json" -Raw | ConvertFrom-Json).version
  if (Test-Path $Exe) { Remove-Item $Exe -Force } # these files replaced the .exe's, so Settings > Apps lists Kestrel once
  New-Item $Reg -Force | Out-Null
  @{ DisplayName = 'Kestrel'; DisplayVersion = $version; Publisher = 'Kestrel'; DisplayIcon = "$Dir\assets\kestrel.ico"; InstallLocation = $Dir; NoModify = 1; NoRepair = 1
     UninstallString = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$Dir\install\install.ps1`" -Uninstall" }.GetEnumerator() |
    ForEach-Object { New-ItemProperty $Reg -Name $_.Key -Value $_.Value -PropertyType $(if ($_.Value -is [int]) { 'DWord' } else { 'String' }) -Force | Out-Null }

  Write-Host "Kestrel $version is installed in the Start menu and on your Desktop. Sign in from Settings inside the app."
  if (-not $env:KESTREL_NO_LAUNCH) { Start-Process $Links[0] }
}
