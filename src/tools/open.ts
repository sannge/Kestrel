// open: a web page, document, folder or app, the way double-clicking it would. Never installers or scripts (checkOpen).
import { spawn } from 'node:child_process';
import { z } from 'zod';
import { ask, checkOpen, resolvePath, worst } from '../safety/index.ts';
import { defineTool } from './tool.ts';

const isWeb = (t: string) => /^https?:/i.test(t);
const isName = (t: string) => !/[\\/~:]/.test(t) && !t.startsWith('.');

/** The OS's own opener. On Windows the target goes in through the environment, so no shell ever parses it. */
function launch(target: string): Promise<void> {
  const [cmd, args, env] = process.platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:KESTREL_OPEN'], { ...process.env, KESTREL_OPEN: target }]
    : process.platform === 'darwin' ? ['open', isName(target) ? ['-a', target] : [target], process.env] : ['xdg-open', [target], process.env];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd as string, args as string[], { env, stdio: 'ignore', windowsHide: true });
    child.on('error', reject).on('exit', (code) => (code ? reject(new Error(`the opener exited with ${code}`)) : resolve()));
  });
}

export const openThing = defineTool({
  name: 'open', effect: 'exec', description: 'Open a web page in the browser, or a document, folder or app (by name, like "Calendar") on this computer.',
  schema: z.object({ target: z.string().min(1).max(2000).refine((t) => !isName(t) || /^[\w .+-]{1,60}$/.test(t), 'an app name is letters, digits and spaces') }),
  // It starts a program on the desktop, so it asks every time (and checkOpen refuses installers and scripts outright).
  check: ({ target }, ctx) => worst(checkOpen(target, ctx.home), ask(isWeb(target) ? `Open ${target} in your browser?` : `Open ${target}?`)),
  async run({ target }, ctx) {
    await launch(isWeb(target) || isName(target) || /^(mailto|ms-settings):/i.test(target) ? target : resolvePath(target, ctx.home));
    return `Opened ${target}.`;
  },
});
