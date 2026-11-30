; Kestrel-Setup.exe, built in CI from a folder that carries its own Node:
;   .\install\install.ps1 -Package DIR
;   ISCC.exe /DSrc=DIR\Kestrel /DVersion=0.2.0 /Odist install\kestrel.iss
; Per-user install like the one-line installer: no admin rights, same folder, listed in Settings > Apps.
#define Run '--disable-warning=ExperimentalWarning ""{app}\bin\kestrel.mjs"" launch'
; Stops only the Kestrel running from its folder, and waits for it, so its files can be replaced or removed. The folder
; is always DefaultDirName; it is named from the environment, not as {app}, because a quote in the user's name
; (C:\Users\O'Neil) would break the command, and the command has no quotes of its own for the same reason.
#define Stop '$d = Join-Path $env:LOCALAPPDATA Programs\Kestrel; $p = Get-Process node, kestrel-helper -ErrorAction SilentlyContinue | Where-Object Path -like (Join-Path $d *); $p | Stop-Process -Force; $p | Wait-Process -Timeout 10 -ErrorAction SilentlyContinue'

[Setup]
AppId=Kestrel
AppName=Kestrel
AppVersion={#Version}
AppPublisher=Kestrel
AppPublisherURL=https://github.com/sannge/Kestrel
DefaultDirName={localappdata}\Programs\Kestrel
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputBaseFilename=Kestrel-Setup
SetupIconFile={#Src}\assets\kestrel.ico
UninstallDisplayIcon={app}\assets\kestrel.ico
Compression=lzma2
SolidCompression=yes
; Kestrel is stopped by PrepareToInstall below, not by Restart Manager: a forced Restart Manager shutdown of the running
; copy cut the whole machine off the network in about half of CI's updates over a running copy.
CloseApplications=no
; Every install, update and removal keeps a log in %TEMP% ("Setup Log ...txt").
SetupLogging=yes
WizardStyle=modern

[InstallDelete]
; An update replaces the whole app, so files a newer version dropped don't linger. Your data lives elsewhere.
Type: filesandordirs; Name: "{app}"

[Registry]
; The one-line installer lists itself under its own key: drop it so Settings > Apps shows Kestrel once.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Uninstall\Kestrel"; Flags: deletekey

[Files]
Source: "{#Src}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
; node.exe is a console program: start it minimized; it hands off to a hidden background copy and exits at once.
Name: "{userprograms}\Kestrel"; Filename: "{app}\node.exe"; Parameters: "{#Run}"; WorkingDir: "{%USERPROFILE}"; IconFilename: "{app}\assets\kestrel.ico"; Flags: runminimized
Name: "{userdesktop}\Kestrel"; Filename: "{app}\node.exe"; Parameters: "{#Run}"; WorkingDir: "{%USERPROFILE}"; IconFilename: "{app}\assets\kestrel.ico"; Flags: runminimized

[Run]
Filename: "{app}\node.exe"; Parameters: "{#Run}"; WorkingDir: "{%USERPROFILE}"; Description: "Open Kestrel"; Flags: nowait postinstall skipifsilent runminimized
; Kestrel's own updater passes /relaunch=1 when the copy it replaced was staying open, so it comes back in the background.
Filename: "{app}\node.exe"; Parameters: "{#Run} --background"; WorkingDir: "{%USERPROFILE}"; Flags: nowait runhidden; Check: Relaunch

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -Command ""{#Stop}; Remove-ItemProperty HKCU:\Software\Microsoft\Windows\CurrentVersion\Run -Name Kestrel -ErrorAction SilentlyContinue"""; Flags: runhidden waituntilterminated; RunOnceId: "StopKestrel"

[Code]
function Relaunch: Boolean;
begin
  Result := ExpandConstant('{param:relaunch|0}') = '1';
end;

// Before any file is replaced: stop the Kestrel running from this folder, the same way the uninstaller does.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var Code: Integer;
begin
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), '-NoProfile -Command "{#Stop}"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Result := '';
end;
