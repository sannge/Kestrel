// Live check from a terminal, with your own logins (the same checks as the Test buttons in Settings).
// Prints PASS / FAIL / SKIP per brain; never prints a key.   npm run check:live [-- claude chatgpt gemini]
import { runCheck, type CheckId } from '../src/core/checks.ts';

const want = (process.argv.slice(2).length ? process.argv.slice(2) : ['claude', 'chatgpt', 'gemini']) as CheckId[];
let failed = 0;
for (const id of want) {
  const r = await runCheck(id);
  if (r.ok === false) failed++;
  console.log(`${r.ok === null ? 'SKIP' : r.ok ? 'PASS' : 'FAIL'}  ${id.padEnd(8)} ${r.text}`);
}
process.exit(failed ? 1 : 0);
