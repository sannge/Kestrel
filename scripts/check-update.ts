// CI check of a self-update: with Kestrel running from its installed place, hand the freshly built installer to the
// updater exactly as Kestrel does, quit Kestrel, and wait for the new copy to come back in the background.
//   node scripts/check-update.ts dist/Kestrel-mac-arm64.dmg | dist\Kestrel-Setup.exe
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import nodePath from 'node:path';
import { dataDir } from '../src/config/dirs.ts';
import { install } from '../src/update/update.ts';
import type { Instance } from '../src/server/instance.ts';

const inst = nodePath.join(dataDir(), 'instance.json'), log = nodePath.join(dataDir(), 'kestrel.log');
const pidNow = () => { try { const { pid } = JSON.parse(fs.readFileSync(inst, 'utf8')) as Instance; process.kill(pid, 0); return pid; } catch { return 0; } };
const wait = async (ok: () => boolean, what: string) => {
  for (const until = Date.now() + 180_000; !ok(); await new Promise((r) => setTimeout(r, 500))) if (Date.now() > until) throw new Error(`${what}: ${fs.readFileSync(log, 'utf8').slice(-2000)}`);
};

await wait(() => pidNow() > 0, 'Kestrel never started');
const old = pidNow(), file = nodePath.join(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-update-')), nodePath.basename(process.argv[2]!));
fs.copyFileSync(process.argv[2]!, file);
const place = process.platform === 'win32' ? nodePath.join(process.env.LOCALAPPDATA!, 'Programs', 'Kestrel') : nodePath.join(os.homedir(), 'Applications', 'Kestrel.app');
await install({ version: 'test', file, sha: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') }, place, true, log, old);
process.kill(old); // Kestrel quits right after it starts the installer
await wait(() => { const p = pidNow(); return p > 0 && p !== old; }, 'Kestrel did not come back after the update');
if (process.platform === 'darwin' && (fs.existsSync(`${place}.old`) || fs.existsSync(`${place}.new`) || !fs.existsSync(nodePath.join(place, 'Contents', 'Resources', 'node')))) throw new Error('The app bundle was not swapped cleanly.');
const now = pidNow(); process.kill(now);
console.log(`Kestrel (pid ${old}) updated itself from ${nodePath.basename(file)} and came back in the background (pid ${now}).`);
