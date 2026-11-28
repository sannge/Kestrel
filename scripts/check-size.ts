// Keeps every source file small enough to read in one sitting.
import fs from 'node:fs';
import nodePath from 'node:path';

const MAX = 300, roots = ['src', 'web', 'bench', 'scripts', 'test', 'bin', 'native'];
const files = roots.flatMap(function walk(d: string): string[] { return fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(nodePath.join(d, e.name)) : /\.(ts|js|mjs|css|html|swift|cs|sh|ps1)$/.test(e.name) ? [nodePath.join(d, e.name)] : [])) : []; });
const big = files.map((f) => [f, fs.readFileSync(f, 'utf8').split('\n').length] as const).filter(([, n]) => n > MAX);
for (const [f, n] of big) console.log(`${f}: ${n} lines (max ${MAX})`);
console.log(`${files.length} files checked, ${big.length} too long.`);
process.exitCode = big.length ? 1 : 0;
