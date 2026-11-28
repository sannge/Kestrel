// A desktop notification, for reminders and finished scheduled tasks. The text goes in as an argument or through
// the environment, never into a script, so nothing in it is ever run.
import { spawn } from 'node:child_process';

export function notify(text: string, title = 'Kestrel'): void {
  const body = text.replace(/\s+/g, ' ').slice(0, 240);
  const [cmd, args] = process.platform === 'darwin'
    ? ['osascript', ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title (item 2 of argv)', '-e', 'end run', body, title]]
    : process.platform === 'win32'
      ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Add-Type -AssemblyName System.Windows.Forms; $n = New-Object System.Windows.Forms.NotifyIcon; $n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true; $n.ShowBalloonTip(10000, $env:KESTREL_TITLE, $env:KESTREL_NOTE, 'Info'); Start-Sleep 10; $n.Dispose()"]]
      : ['notify-send', [title, body]];
  spawn(cmd as string, args as string[], { env: { ...process.env, KESTREL_NOTE: body, KESTREL_TITLE: title }, stdio: 'ignore', windowsHide: true, detached: true })
    .on('error', () => { /* no notifier: the chat still shows it */ }).unref();
}
