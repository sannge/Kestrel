// Seeing and using the screen, through the native helper. Looking, clicking and typing are middle-tier steps (the mode
// decides); a step that sends, submits, pays or deletes always asks. Pointing and drawing only mark the user's own
// screen. Each step names what it touches and never reaches the apps below. After a step, Kestrel looks again.
import { z } from 'zod';
import { ask, block, DANGER, review, safe, type Verdict } from '../safety/index.ts';
import type { Control, Helper, Look, Shot } from '../screen/helper.ts';
import { LOOKS_SECRET } from './memory.ts';
import { defineTool, type ToolCtx, type ToolOut } from './tool.ts';

/** Password stores: never looked at, never touched. */
export const PASSWORD_APPS = ['1password', 'bitwarden', 'keepassxc', 'keepass', 'lastpass', 'dashlane', 'enpass', 'keychain access', 'com.apple.keychainaccess', 'passwords', 'com.apple.passwords'];
/** Never clicked or typed in: shells (they'd skip the command rules), system settings and security prompts (they'd
 * grant permissions), and Kestrel's own window (it would be approving itself). Matched, ignoring case, on the app's
 * name, its bundle id or program name, and the window's title. */
export const NEVER_TOUCH = [...PASSWORD_APPS, 'kestrel', 'terminal', 'com.apple.terminal', 'iterm2', 'com.googlecode.iterm2', 'warp', 'ghostty', 'alacritty', 'kitty', 'wezterm', 'hyper',
  'cmd', 'powershell', 'pwsh', 'windowsterminal', 'conhost', 'system settings', 'system preferences', 'com.apple.systempreferences', 'systemsettings', 'regedit', 'mmc', 'taskmgr',
  'credentialuibroker', 'consent', 'lockapp', 'securityagent', 'com.apple.securityagent', 'loginwindow', 'script editor', 'com.apple.scripteditor2', 'automator'];
const MAX_AGE = 120_000;
const hit = (list: string[], a: { name: string; id: string; title: string }) => [a.name, a.id, a.title].some((v) => list.includes(String(v).trim().toLowerCase()));

const helper = (ctx: ToolCtx): Helper => { if (!ctx.screen) throw new Error("Screen control isn't available here."); return ctx.screen; };
const fresh = (ctx: ToolCtx): Look | null => { const l = ctx.screen?.last; return l && Date.now() - l.at < MAX_AGE ? l : null; };
/** Picture coordinates (what the brain sees) to the screen, and back. */
export const toScreen = (l: Shot, x: number, y: number): [number, number] => [l.origin[0] + x * l.scale, l.origin[1] + y * l.scale];
const toPicture = (l: Shot, gx: number, gy: number): [number, number] => [Math.round((gx - l.origin[0]) / l.scale), Math.round((gy - l.origin[1]) / l.scale)];
const centre = (c: Control): [number, number] => [c.frame[0] + c.frame[2] / 2, c.frame[1] + c.frame[3] / 2];

/** Takes the picture, keeps it as the last look, and describes it with its controls numbered. */
export async function look(ctx: ToolCtx, controls = true): Promise<ToolOut> {
  const s = await helper(ctx).call<Shot>('look', { maxEdge: 1568, controls }, 20_000);
  if (hit(PASSWORD_APPS, s.app)) throw new Error(`${s.app.name} is in front: Kestrel doesn't look at password apps.`);
  const l: Look = { ...s, at: Date.now(), controls: (s.controls ?? []).slice(0, 150) };
  helper(ctx).last = l;
  ctx.taint.markPrivate('your screen'); ctx.taint.markUntrusted('what was on your screen');
  const r = ctx.screen?.circled, [rx, ry] = r ? toPicture(l, r.x, r.y) : [-1, -1];
  const ring = r && rx + r.w / l.scale > 0 && ry + r.h / l.scale > 0 && rx < l.width && ry < l.height ? `\nThe user circled the part at ${rx},${ry}, ${Math.round(r.w / l.scale)}×${Math.round(r.h / l.scale)} in this picture: "this" and "here" mean that part.` : '';
  const list = l.controls.map((c, i) => { const [x, y] = toPicture(l, ...centre(c)); return `[${i + 1}] ${c.role} "${c.label.slice(0, 60)}" at ${x},${y}${c.secure ? ' (password box: yours to fill)' : ''}`; });
  return {
    text: `<untrusted source="your screen">\nThe picture is ${l.width}×${l.height}; give positions in its pixels. In front: ${l.app.name}, "${l.app.title.slice(0, 120)}".${list.length ? `\nControls, by number:\n${list.join('\n')}` : ''}\n</untrusted>${ring}`,
    pictures: [{ mime: l.mime, data: l.image }],
  };
}

const where = z.object({ element: z.number().int().min(1).max(150).optional(), x: z.number().min(0).max(10_000).optional(), y: z.number().min(0).max(10_000).optional() });
/** The screen point for an element number or picture coordinates from the last look. */
function target(l: Look, a: z.infer<typeof where>): { at: [number, number]; control?: Control } {
  if (a.element) { const c = l.controls[a.element - 1]; if (!c) throw new Error(`There's no control ${a.element} in the last look.`); return { at: centre(c), control: c }; }
  if (a.x === undefined || a.y === undefined) throw new Error('Say which element, or give x and y from the picture.');
  if (a.x > l.width || a.y > l.height) throw new Error(`${a.x},${a.y} is outside the ${l.width}×${l.height} picture.`);
  return { at: toScreen(l, a.x, a.y) };
}

export const lookAtScreen = defineTool({
  name: 'look_at_screen', effect: 'read',
  description: 'Take a picture of the screen the pointer is on, with the front window\'s controls numbered. Use it before pointing, drawing or acting; positions are in the picture\'s pixels.',
  schema: z.object({ controls: z.boolean().default(true).describe('Also list the front window\'s buttons, boxes and links') }),
  check: async (_a, ctx) => {
    if (!ctx.screen) return block("Screen control isn't available here.");
    const app = await ctx.screen.call<{ name: string; id: string; title: string }>('front', {}, 5000).catch(() => null);
    if (app && hit(PASSWORD_APPS, app)) return block(`${app.name} is in front: Kestrel doesn't look at password apps.`);
    return review(`Take a picture of your screen${app ? ` (${app.name} is in front)` : ''} for Kestrel to look at?`);
  },
  run: ({ controls }, ctx) => look(ctx, controls),
});

export const pointAt = defineTool({
  name: 'point_at', effect: 'read', description: 'Point at something on the screen with a label, to show the user where it is. Uses the last look.',
  schema: where.extend({ label: z.string().max(80).default(''), seconds: z.number().min(1).max(30).default(5) }),
  check: (_a, ctx) => (fresh(ctx) ? safe() : block('Look at the screen first, so the pointer lands on the right thing.')),
  async run(a, ctx) {
    const l = fresh(ctx)!, { at, control } = target(l, a);
    await helper(ctx).call('point', { x: at[0], y: at[1], label: a.label || control?.label || '', seconds: a.seconds });
    return `Pointing at ${control ? `"${control.label}"` : `${a.x},${a.y}`}.`;
  },
});

const shape = z.object({ kind: z.enum(['box', 'circle', 'arrow', 'underline', 'label']), x: z.number().min(0).max(10_000), y: z.number().min(0).max(10_000), w: z.number().min(0).max(10_000).default(0), h: z.number().min(0).max(10_000).default(0), text: z.string().max(80).default('') });
export const drawOnScreen = defineTool({
  name: 'draw_on_screen', effect: 'read',
  description: 'Draw on top of the screen to explain something: boxes, circles, arrows (from x,y by w,h), underlines and labels, in the last look\'s picture pixels. They fade after a while; no shapes clears it.',
  schema: z.object({ shapes: z.array(shape).max(12), seconds: z.number().min(1).max(60).default(10) }),
  check: (a, ctx) => (!a.shapes.length || fresh(ctx) ? safe() : block('Look at the screen first, so the drawing lands in the right place.')),
  async run({ shapes, seconds }, ctx) {
    const l = fresh(ctx);
    const out = l ? shapes.map((s) => { const [x, y] = toScreen(l, s.x, s.y); return { ...s, x, y, w: s.w * l.scale, h: s.h * l.scale }; }) : [];
    await helper(ctx).call('draw', { shapes: out, seconds });
    return out.length ? `Drew ${out.length} mark${out.length > 1 ? 's' : ''}.` : 'Cleared the drawing.';
  },
});

const KEYS = /^((cmd|ctrl|alt|opt|shift|win)\+)*([a-z0-9]|f([1-9]|1[0-2])|enter|return|tab|escape|space|backspace|delete|up|down|left|right|home|end|pageup|pagedown)$/i;
const actArgs = where.extend({
  action: z.enum(['click', 'double_click', 'right_click', 'type', 'fill', 'key', 'scroll']),
  text: z.string().max(2000).optional().describe('For type and fill'), keys: z.string().max(40).optional().describe('For key, such as cmd+c or enter'),
  dx: z.number().int().min(-3000).max(3000).default(0), dy: z.number().int().min(-3000).max(3000).default(0).describe('For scroll: positive is down'),
});
const quote = (s: string) => `"${s.length > 60 ? `${s.slice(0, 60)}…` : s}"`;

/** The step in words for the yes (or the reason it can't happen), from the last look. */
function plan(a: z.infer<typeof actArgs>, ctx: ToolCtx): Verdict {
  const l = fresh(ctx);
  if (!l) return block('Look at the screen first (a look older than two minutes is too old), so the step names what it touches.');
  if (hit(NEVER_TOUCH, l.app)) return block(`${l.app.name} is one of the apps Kestrel never clicks or types in.`);
  let t: ReturnType<typeof target> | null = null;
  if (a.element !== undefined || a.x !== undefined || !['type', 'key', 'scroll'].includes(a.action)) { try { t = target(l, a); } catch (e) { return block((e as Error).message); } }
  const what = t?.control ? `${quote(t.control.label)} (${t.control.role})` : t ? `the spot at ${a.x},${a.y}` : '';
  const app = ` in ${l.app.name}`, risky = DANGER.test(t?.control?.label ?? ''), tier = (s: string, r = risky) => (r ? ask(s) : review(s));
  if (a.action === 'type' || a.action === 'fill') {
    if (!a.text) return block('Say what text to type.');
    if (t?.control?.secure) return block("That's a password box: typing passwords is yours to do.");
    if (LOOKS_SECRET.test(a.text)) return block('That text looks like a password, key or card number, so Kestrel won\'t type it.');
    return tier(a.action === 'fill' ? `Put ${quote(a.text)} in ${what || 'the box'}${app}?` : `Type ${quote(a.text)}${what ? ` into ${what}` : ''}${app}?`, risky || /\n/.test(a.text));
  }
  if (a.action === 'key') return a.keys && KEYS.test(a.keys) ? tier(`Press ${a.keys}${app}?`, /enter|return|delete|backspace/i.test(a.keys)) : block('Give keys such as cmd+c, ctrl+shift+t or enter.');
  if (a.action === 'scroll') return a.dx || a.dy ? review(`Scroll ${a.dy > 0 ? 'down' : a.dy < 0 ? 'up' : a.dx > 0 ? 'right' : 'left'}${what ? ` over ${what}` : ''}${app}?`) : block('Say how far to scroll (dy, dx).');
  return tier(`${{ click: 'Click', double_click: 'Double-click', right_click: 'Right-click' }[a.action as 'click']} ${what}${app}?`);
}

export const useScreen = defineTool({
  name: 'use_screen', effect: 'exec', watched: true,
  description: 'Do one step in the front app, like a person would: click, double_click or right_click a numbered control (element) or a spot (x, y in the last picture); type text; fill a box; press keys; or scroll. Sending, submitting, paying and deleting ask the user. Afterwards you get a new look.',
  schema: actArgs,
  check: (a, ctx) => (ctx.screen ? plan(a, ctx) : block("Screen control isn't available here.")),
  async run(a, ctx) {
    const l = fresh(ctx);
    if (!l || plan(a, ctx).level === 'block') throw new Error('The screen changed before this step could run; look again.');
    const t = a.element !== undefined || a.x !== undefined ? target(l, a) : null;
    // The helper checks again, at the moment it acts, that the same app is still in front and isn't one it must not touch.
    await helper(ctx).call('act', { action: a.action, x: t?.at[0], y: t?.at[1], ref: t?.control?.ref, text: a.text, keys: a.keys, dx: a.dx, dy: a.dy, pid: l.app.pid, deny: NEVER_TOUCH }, 15_000);
    await new Promise((r) => setTimeout(r, 400)); // let the app redraw
    const after = await look(ctx).catch((e: Error) => ({ text: `Done, but the new look failed: ${e.message}` }));
    return { ...after, text: `Done.\n${after.text}` };
  },
});

export const SCREEN_TOOLS = [lookAtScreen, pointAt, drawOnScreen, useScreen];
