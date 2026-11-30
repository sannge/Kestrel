// Automatic updates, with GitHub Releases as the only server. Every 6 hours Kestrel asks GitHub for the newest
// release of sannge/Kestrel. When it's newer, Kestrel downloads this computer's installer from that release, checks
// it against the release's SHA256SUMS.txt, and installs it once Kestrel is idle (no window open, nothing running),
// then opens again in the background if it was staying open. Only a copy installed from a release (the .dmg, the
// setup or the one-line installers) updates itself; a git checkout updates with git.
import fs from 'node:fs';
import crypto from 'node:crypto';
import nodePath from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { fileURLToPath } from 'node:url';

const API = 'https://api.github.com/repos/sannge/Kestrel/releases/latest', FILES = 'https://github.com/sannge/Kestrel/releases/download/';
const ROOT = nodePath.resolve(fileURLToPath(import.meta.url), '../../..'), EVERY = 6 * 3600_000, MAX = 1 << 30;
export const VERSION = (JSON.parse(fs.readFileSync(nodePath.join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;

export interface Ready { version: string; file: string; sha: string }
export interface Target { asset: string; place: string }

/** True when tag (v1.2.3 or V1.2.3) is a later version than current. */
export function newer(tag: string, current: string): boolean {
  const p = (v: string) => v.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0), a = p(tag), b = p(current);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return /-/.test(current) && !/-/.test(tag); // 0.3.0 is newer than 0.3.0-beta.1
}

/** What an update replaces: the Kestrel.app bundle on an Apple silicon Mac, the install folder on Windows; null otherwise. */
export function target(root = ROOT, platform = process.platform, arch = process.arch, env = process.env): Target | null {
  if (platform === 'darwin' && arch === 'arm64' && /\.app\/Contents\/Resources\/app$/.test(root)) return { asset: 'Kestrel-mac-arm64.dmg', place: nodePath.posix.resolve(root, '../../..') };
  if (platform === 'win32' && env.LOCALAPPDATA && root.toLowerCase() === nodePath.win32.join(env.LOCALAPPDATA, 'Programs', 'Kestrel').toLowerCase()) return { asset: 'Kestrel-Setup.exe', place: root };
  return null;
}

const sha256 = async (file: string) => { const h = crypto.createHash('sha256'); await pipeline(fs.createReadStream(file), h); return h.digest('hex'); };

/** Downloads the newest release's installer into dir when it's newer than current, checked against SHA256SUMS.txt. */
export async function fetchUpdate(asset: string, dir: string, current = VERSION, api = API, files = FILES): Promise<Ready | null> {
  const get = async (url: string, ms: number) => { const r = await fetch(url, { headers: { 'user-agent': 'Kestrel', accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(ms) }); if (!r.ok || !r.body) throw new Error(`GitHub answered ${r.status} for ${url}`); return r; };
  const rel = await (await get(api, 30_000)).json() as { tag_name: string; assets: { name: string; size: number; browser_download_url: string }[] };
  if (!newer(rel.tag_name, current)) return null;
  const find = (name: string) => {
    const a = rel.assets.find((x) => x.name === name);
    if (!a || !a.browser_download_url.startsWith(files) || a.size > MAX) throw new Error(`Release ${rel.tag_name} has no usable ${name}.`);
    return a;
  };
  const sums = await (await get(find('SHA256SUMS.txt').browser_download_url, 30_000)).text(), a = find(asset);
  const want = sums.split('\n').map((l) => /^([0-9a-f]{64}) [ *](.+)$/.exec(l.trim())).find((m) => m?.[2] === asset)?.[1];
  if (!want) throw new Error(`Release ${rel.tag_name} lists no checksum for ${asset}.`);
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = nodePath.join(dir, asset), part = `${file}.part`, res = await get(a.browser_download_url, 1_800_000);
  let n = 0;
  const cap = async function* (src: AsyncIterable<Buffer>) { for await (const c of src) { if ((n += c.length) > a.size) throw new Error(`${asset} is bigger than GitHub said.`); yield c; } };
  const out = fs.createWriteStream(part, { mode: 0o600 }); // On a failure, wait for it to close: it may still be opening, and would make the file after we remove it.
  try { await pipeline(Readable.fromWeb(res.body as ReadableStream), cap, out); } catch (e) { if (!out.closed) await new Promise<void>((r) => out.once('close', () => r())); fs.rmSync(part, { force: true }); throw e; }
  if ((await sha256(part)) !== want) { fs.rmSync(part, { force: true }); throw new Error(`${asset} from ${rel.tag_name} did not match its checksum, so it was thrown away.`); }
  fs.renameSync(part, file);
  return { version: rel.tag_name.replace(/^v/i, ''), file, sha: want };
}

// The Mac swap: copy the new app out of the .dmg while the old one still runs, wait for it to quit, then swap the
// bundles (putting the old one back if the swap fails) and open the new one in the background. hdiutil's own check is
// skipped: the SHA-256 was just checked, and the check reads the whole 500 MB image a second time.
const MAC = `set -e
v=$(mktemp -d); hdiutil attach -nobrowse -readonly -noverify -mountpoint "$v" "$1" >/dev/null
rm -rf "$2.new"; ditto "$v/Kestrel.app" "$2.new"; hdiutil detach "$v" >/dev/null
echo "[kestrel] update copied, waiting for pid $3 to quit"
while kill -0 "$3" 2>/dev/null; do sleep 0.2; done
mv "$2" "$2.old"; mv "$2.new" "$2" || mv "$2.old" "$2"; rm -rf "$2.old" "$1"
[ -z "$4" ] || open "$2" --args --background
echo "[kestrel] updated $2"`;

/** Checks the download again, then starts the installer on its own; Kestrel quits right after. relaunch: open again in the background. */
export async function install(ready: Ready, place: string, relaunch: boolean, log: string, pid = process.pid, platform = process.platform): Promise<void> {
  if ((await sha256(ready.file)) !== ready.sha) throw new Error('The downloaded update changed on disk, so it was not installed.');
  const [cmd, args] = platform === 'win32'
    ? [ready.file, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', ...(relaunch ? ['/relaunch=1'] : [])]]
    : ['/bin/sh', ['-c', MAC, 'kestrel-update', ready.file, place, String(pid), relaunch ? '1' : '']];
  const out = fs.openSync(log, 'a');
  try { // the child keeps its own copy of the log. An installer that can't start (blocked, gone) fails the install here:
    // an 'error' event nobody hears would end Kestrel, which would then quit as if it were updating.
    await new Promise<void>((resolve, reject) => {
      const child = spawn(cmd, args, { cwd: nodePath.dirname(ready.file), detached: true, windowsHide: true, stdio: ['ignore', out, out] });
      child.once('error', reject).once('spawn', () => { child.unref(); resolve(); });
    });
  } finally { fs.closeSync(out); }
}

/** Looks a minute after start and every 6 hours while enabled; onReady gets the first update that downloads. */
export function watchUpdates(enabled: () => boolean, dir: string, onReady: (r: Ready) => void, to = target()): () => void {
  if (!to) return () => {};
  let ready = false;
  const look = () => { if (!ready && enabled()) fetchUpdate(to.asset, dir).then((r) => { if (r) { ready = true; onReady(r); } }, (e: Error) => console.error('[kestrel] update:', e.message)); };
  const first = setTimeout(look, 60_000), t = setInterval(look, EVERY);
  first.unref(); t.unref();
  return () => { clearTimeout(first); clearInterval(t); };
}
