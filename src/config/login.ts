// Open at login, off unless the user turns it on in Settings: a LaunchAgent on a Mac, a Run entry on Windows. Either
// starts Kestrel in the background (menu bar or notification area, no window) so reminders and the talk key work.
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { execFileSync } from 'node:child_process';

const LABEL = 'io.github.sannge.kestrel', RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
export const plistFile = (home = os.homedir()) => nodePath.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`);
const xml = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

/** How this copy starts itself in the background. Inside Kestrel.app it goes through the app, so the Mac's
 * Screen Recording and Accessibility choices (made for Kestrel) still apply. */
export function loginCommand(entry = process.argv[1]!, platform = process.platform): string[] {
  const app = /^(.*?\.app)\/Contents\//.exec(entry)?.[1];
  return app && platform === 'darwin' ? ['/usr/bin/open', '-g', '-a', app, '--args', '--background'] : [process.execPath, ...process.execArgv, entry, 'launch', '--background'];
}
export function plist(cmd: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n  <key>Label</key><string>${LABEL}</string>\n`
    + `  <key>ProgramArguments</key><array>${cmd.map((a) => `<string>${xml(a)}</string>`).join('')}</array>\n  <key>RunAtLoad</key><true/>\n</dict></plist>\n`;
}

export function openAtLogin(platform = process.platform, home = os.homedir()): boolean {
  if (platform === 'darwin') return fs.existsSync(plistFile(home));
  if (platform === 'win32') { try { execFileSync('reg', ['query', RUN, '/v', 'Kestrel'], { stdio: 'ignore', windowsHide: true }); return true; } catch { return false; } }
  return false;
}
export function setOpenAtLogin(on: boolean, platform = process.platform, home = os.homedir()): void {
  if (platform === 'darwin') {
    if (!on) return fs.rmSync(plistFile(home), { force: true });
    fs.mkdirSync(nodePath.dirname(plistFile(home)), { recursive: true }); fs.writeFileSync(plistFile(home), plist(loginCommand()), { mode: 0o644 });
  } else if (platform === 'win32') {
    const cmd = loginCommand().map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(' ');
    execFileSync('reg', on ? ['add', RUN, '/v', 'Kestrel', '/t', 'REG_SZ', '/d', cmd, '/f'] : ['delete', RUN, '/v', 'Kestrel', '/f'], { stdio: 'ignore', windowsHide: true });
  } else throw new Error('Open at login is for the Mac and Windows apps.');
}
