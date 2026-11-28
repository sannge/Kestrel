# Builds the Windows screen helper with the C# compiler that comes with Windows (.NET Framework 4.8), so nothing
# needs installing. Without it, Kestrel still works; it just can't see or use the screen.
param([switch]$Strict)
$fx = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
function Skip($why) { Write-Host "Screen control skipped: $why."; if ($Strict) { exit 1 }; exit 0 }
if (-not (Test-Path "$fx\csc.exe")) { Skip "this Windows has no .NET Framework 4 compiler" }
$bin = Join-Path $PSScriptRoot '..\bin'; New-Item -ItemType Directory -Force $bin | Out-Null
& "$fx\csc.exe" /nologo /optimize+ /target:winexe /platform:anycpu "/out:$bin\kestrel-helper.exe" "/lib:$fx\WPF" `
  /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll /r:UIAutomationClient.dll /r:UIAutomationTypes.dll /r:WindowsBase.dll /r:System.Speech.dll `
  "$PSScriptRoot\*.cs"
if ($LASTEXITCODE) { Skip "the helper didn't build" }
Write-Host 'Built the screen helper.'
