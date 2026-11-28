// Opens Kestrel in its own app window: Edge or Chrome in app mode, with a separate profile, so no browser
// extension or other tab can see the page. Falls back to the default browser if neither is installed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import nodePath from 'node:path';

function candidates(): string[] {
  const env = process.env;
  if (process.platform === 'win32') return [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [
    nodePath.join(d!, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), nodePath.join(d!, 'Google', 'Chrome', 'Application', 'chrome.exe')]);
  if (process.platform === 'darwin') return ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`);
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/snap/bin/chromium'];
}

export function openWindow(url: string, profileDir: string): void {
  const browser = candidates().find((p) => fs.existsSync(p));
  const detach = { detached: true, stdio: 'ignore' as const };
  if (browser) {
    spawn(browser, [`--app=${url}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--window-size=1280,860'], detach).unref();
    return;
  }
  const [cmd, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args as string[], detach).unref();
}
