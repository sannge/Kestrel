#!/usr/bin/env node
// Kestrel needs Node 22.18 or newer (built-in SQLite and TypeScript type stripping).
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 18)) {
  console.error(`Kestrel needs Node.js 22.18 or newer; this is ${process.versions.node}. Get it from https://nodejs.org`);
  process.exit(1);
}
await import('../src/main.ts');
