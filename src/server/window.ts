// Opens Kestrel in its own app window: Edge or Chrome in app mode, with a separate profile, so no browser
// extension or other tab can see the page. Falls back to the default browser if neither is installed.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import nodePath from 'node:path';

function candidates(): string[] {
  const env = process.env;
  if (process.platform === 'win32') return [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [
    nodePath.join(d!, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), nodePath.join(d!, 'Google', 'Chrome', 'Application', 'chrome.exe')]);
  if (process.platform === 'darwin') return ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`);
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/snap/bin/chromium'];
}

/** Returns the browser process when Kestrel started one, so it can be closed with Kestrel. */
export function openWindow(url: string, profileDir: string): ChildProcess | undefined {
  if (process.env.KESTREL_NO_WINDOW) return; // CI runners have no screen to show it on; the open link holds a one-time key, so it isn't logged
  const browser = candidates().find((p) => fs.existsSync(p));
  if (!browser) return void openExternal(url);
  const child = spawn(browser, [`--app=${url}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,860'], { detached: true, stdio: 'ignore' });
  child.on('error', () => void openExternal(url)); child.unref();
  return child;
}

/** Opens a link in the user's default browser (for provider sign-in pages, which need their usual browser). */
export function openExternal(url: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args as string[], { detached: true, stdio: 'ignore' }).on('error', (e) => console.error('[kestrel] could not open a browser:', e.message)).unref();
}

/** Opens a settings file in a plain text editor (Notepad, TextEdit, or the desktop's default). */
export function editFile(file: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['notepad.exe', [file]] : process.platform === 'darwin' ? ['open', ['-t', file]] : ['xdg-open', [file]];
  spawn(cmd, args as string[], { detached: true, stdio: 'ignore' }).on('error', (e) => console.error('[kestrel] could not open an editor:', e.message)).unref();
}
