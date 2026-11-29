// search_files: find text (or a file name) under a folder, like grep, without reading anything the policy keeps out.
import fs from 'node:fs';
import nodePath from 'node:path';
import { z } from 'zod';
import { checkRead } from '../safety/index.ts';
import { inside } from './files.ts';
import { clip, defineTool } from './tool.ts';

const MAX_FILES = 20_000, MAX_SIZE = 1_000_000, MAX_HITS = 60, SKIP = /^(\.|node_modules$|__pycache__$|Library$|AppData$)/;

export const searchFiles = defineTool({
  name: 'search_files', effect: 'read',
  description: 'Find files under a folder whose name or text contains some words (not case-sensitive). Gives path:line and the line.',
  schema: z.object({ folder: z.string().min(1).max(1000), text: z.string().min(2).max(200) }),
  check: ({ folder }, ctx) => checkRead(folder, ctx.home, { cwd: ctx.cwd, recursive: true }),
  async run({ folder, text }, ctx) {
    const root = checkRead(folder, ctx.home, { cwd: ctx.cwd, recursive: true }).path, needle = text.toLowerCase(), hits: string[] = [];
    const stack = [root]; let files = 0;
    while (stack.length && files < MAX_FILES && hits.length < MAX_HITS && !ctx.signal.aborted) {
      const dir = stack.pop()!;
      let entries: fs.Dirent[] = []; try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        const p = nodePath.join(dir, e.name);
        if (SKIP.test(e.name) || checkRead(p, ctx.home).level !== 'safe') continue; // keys and other apps' data stay unread
        if (e.isDirectory()) { stack.push(p); continue; }
        if (!e.isFile() || ++files > MAX_FILES) continue;
        const rel = nodePath.relative(root, p) || e.name;
        if (e.name.toLowerCase().includes(needle)) hits.push(`${rel} (name)`);
        try {
          if ((await fs.promises.stat(p)).size > MAX_SIZE) continue;
          const buf = await fs.promises.readFile(p);
          if (buf.subarray(0, 8000).includes(0)) continue;
          buf.toString('utf8').split('\n').forEach((l, i) => { if (hits.length < MAX_HITS && l.toLowerCase().includes(needle)) hits.push(`${rel}:${i + 1}: ${l.trim().slice(0, 300)}`); });
        } catch { /* unreadable: skip */ }
      }
    }
    ctx.taint.markPrivate(`the ${nodePath.basename(root) || root} folder`);
    if (nodePath.relative(ctx.memory.notes, root) && !inside(root, ctx.memory.notes)) ctx.taint.markUntrusted(`files in ${nodePath.basename(root) || root}`);
    return hits.length ? clip(hits.join('\n') + (hits.length >= MAX_HITS ? `\n… stopped at ${MAX_HITS} matches; search a smaller folder or more exact words.` : '')) : `Nothing under ${folder} contains "${text}" (looked at ${Math.min(files, MAX_FILES)} files).`;
  },
});
