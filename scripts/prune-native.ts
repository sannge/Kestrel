// Run by the installers: the embedding runtime ships native builds for every OS; keep only this computer's.
import fs from 'node:fs';
import nodePath from 'node:path';

const root = nodePath.join(import.meta.dirname, '..', 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6');
let removed = 0;
for (const os of fs.existsSync(root) ? fs.readdirSync(root) : []) {
  for (const arch of fs.readdirSync(nodePath.join(root, os))) {
    if (os !== process.platform || arch !== process.arch) { fs.rmSync(nodePath.join(root, os, arch), { recursive: true, force: true }); removed++; }
  }
}
console.log(`Kept the ${process.platform}-${process.arch} runtime, removed ${removed} others.`);
