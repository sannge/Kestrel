// CI check after an install: the desktop shortcut started Kestrel in the background, it answers a second launch with
// its key, and it stops cleanly.   node scripts/smoke-launch.ts
import fs from 'node:fs';
import nodePath from 'node:path';
import { dataDir } from '../src/config/dirs.ts';
import { showRunning, type Instance } from '../src/server/instance.ts';

const file = nodePath.join(dataDir(), 'instance.json'), until = Date.now() + 120_000;
while (!fs.existsSync(file) && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
if (!fs.existsSync(file)) throw new Error(`Kestrel never started: ${fs.readFileSync(nodePath.join(dataDir(), 'kestrel.log'), 'utf8').slice(-2000)}`);
if (!(await showRunning(dataDir()))) throw new Error('The running Kestrel did not answer a second launch.');
const { pid } = JSON.parse(fs.readFileSync(file, 'utf8')) as Instance;
process.kill(pid);
console.log(`Kestrel started from the shortcut (pid ${pid}), reopened its window on a second launch, and was stopped.`);
