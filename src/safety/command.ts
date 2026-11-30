// Classifies a shell command line as safe, review (the middle tier), ask or block by looking at every command it would run, every file it
// would read or write and every folder it moves into. The rules for single programs live in rules.ts.
import { ask, block, review, safe, worst, type Verdict } from './verdict.ts';
import { checkRead, checkWrite, inReadOnly, keyFileBelow, READ_ONLY_REASON, remembering, resolvePath, slash } from './paths.ts';
import { isForkBomb, splitCommand, type Part, type Word } from './lexer.ts';
import { expandGlob } from './glob.ts';
import { programRule, progName, positionals, isRecursive, pathArgs } from './rules.ts';
import { HIJACK, LOOK, WRAPPERS, WRAPPER_VALUES } from './programs.ts';
import { CONTENT_READERS, searchOperands, seesHidden } from './reads.ts';

/** cwd null: a folder the outer command moved to that I can't tell. budget: files the whole line may look at on disk (shared with nested shells). */
export interface CommandOpts { exists?: (p: string) => boolean; cwd?: string | null; own?: string | null; readOnly?: string[]; win?: boolean; budget?: { left: number } }
export interface Ctx { home: string; opts: CommandOpts & { budget: { left: number } }; win: boolean; cwd: string | null; depth: number }
const WALK = 20_000;

const FLOW = new Set(['for', 'while', 'until', 'if', 'then', 'else', 'elif', 'do', 'done', 'fi', 'case', 'esac', 'select', 'function', '!', 'in']);
const SINKS = /^(\/dev\/(null|stdout|stderr|tty)|nul|\$null)$/i;

/** ~user, ~+ (this folder) and ~- (the last one) name folders I can't see; a plain ~ or ~/ is home. */
const OTHER_TILDE = /(^|[=:])~(?!\/|$|:)/;
/** $HOME, ${HOME} and %USERPROFILE% are known; every other variable is not. */
function expandHome(w: Word, home: string, win = false): Word {
  if (!w.vars) return !win && OTHER_TILDE.test(w.v) ? { ...w, vars: true } : w;
  const v = w.v.replace(/\$\{HOME\}|\$HOME\b|%USERPROFILE%|%HOMEPATH%|\$env:USERPROFILE|\$env:HOME/gi, slash(home));
  return { ...w, v, vars: /\$[\w{(]|%\w+%|![\w]+!|\{[^{}]*(,|\.\.)[^{}]*\}/.test(v) || (!win && OTHER_TILDE.test(v)) }; // a{b,c} stays unknown
}

export const classifyCommand = (cmd: string, home: string, opts: CommandOpts = {}, depth = 0): Verdict => remembering(() => classifyLine(cmd, home, opts, depth));
function classifyLine(cmd: string, home: string, opts: CommandOpts, depth: number): Verdict {
  const text = String(cmd ?? '').trim();
  if (!text) return ask('That command is empty.');
  if (depth > 4) return ask('That command nests shells too deeply to follow.');
  if (isForkBomb(text)) return block('That defines a function that calls itself without end (a fork bomb).');
  const win = opts.win ?? /^[a-z]:[\\/]/i.test(home);
  const parts = splitCommand(text, { win });
  if (!parts) return ask("I can't tell where that command's quotes end.");
  const ctx: Ctx = { home, opts: { ...opts, budget: opts.budget ?? { left: WALK } }, win, cwd: opts.cwd === null ? null : resolvePath(opts.cwd ?? home, home), depth };
  return worst(...parts.map((p) => classifyPart(p, ctx)));
}

function classifyPart(part: Part, ctx: Ctx): Verdict {
  const out: Verdict[] = [];
  if (part.group) out.push(ask('That groups commands in a way I check as one unknown step.'));
  if (part.background) out.push(ask('That keeps running in the background.'));
  if (part.heredoc) out.push(ask('That feeds the command text written inline.'));
  if (part.escape) out.push(ask('That uses cmd escapes I check as unknown.'));
  if (part.subst) out.push(ask('That runs a command inside the command.'));
  let words = part.words.map((w) => expandHome(w, ctx.home, ctx.win));
  while (words[0] && !words[0].quoted && FLOW.has(words[0].v)) { out.push(review('That is a loop or condition: each step is checked.')); words = words.slice(1); }
  // cmd ends a command's name at , ; or = too (rd=/s=/q=C:\x is rd /s /q C:\x), and has no NAME=value prefix.
  const h0 = words[0];
  if (ctx.win && h0 && /[,;=\v\f\xff]/.test(h0.v)) words = [...h0.v.split(/[,;=\v\f\xff]+/).filter(Boolean).map((v) => ({ ...h0, v })), ...words.slice(1)];
  while (words[0] && !ctx.win && (!words[0].quoted || (words[0].qat ?? 0) > words[0].v.indexOf('=')) && /^[A-Za-z_]\w*=/.test(words[0].v)) { out.push((HIJACK.test(words[0].v) ? ask : review)(`That sets ${words[0].v.split('=')[0]} for the command, which can change what it runs.`)); words = words.slice(1); }
  // Look through wrappers (env, nohup, timeout 5, xargs ...) to the program that really runs.
  while (words[0] && !words[0].vars && !words[0].subst && WRAPPERS.has(progName(words[0].v))) {
    const name = progName(words[0].v);
    if (/[\\/]/.test(words[0].v)) out.push(review(`That runs ${words[0].v} by its path.`));
    words = words.slice(1);
    if (name === 'env' && !words.length) break;
    if (['xargs', 'watch', 'start', 'exec'].includes(name)) out.push(ask(`${name} runs other commands.`));
    while (words[0] && (/^-/.test(words[0].v) || /^\d+[smhd]?$/.test(words[0].v) || /^[A-Za-z_]\w*=/.test(words[0].v))) {
      const opt = words[0].v;
      if (/^[A-Za-z_]\w*=/.test(opt)) out.push((HIJACK.test(opt) ? ask : review)('That sets an environment variable for the command.'));
      if (name === 'env' && /^(-S|--split-string)/.test(opt)) out.push(ask('env -S runs a command written as one string.'));
      if (name === 'env' && /^(-C|--chdir)/.test(opt)) ctx.cwd = null;
      if (name === 'command' && /^-[a-zA-Z]*[vV]/.test(opt)) return worst(...out, ...redirects(part, ctx)); // command -v x only says where x is
      words = words.slice(WRAPPER_VALUES[name]?.has(opt) ? 2 : 1); // -u NAME, -s HUP, -o L: the next word is the option's value
    }
  }
  out.push(...redirects(part, ctx));
  if (!words.length) return worst(...out);
  const head = words[0] as Word;
  if (head.vars || head.subst || (head.glob && !/^\[\[?$/.test(head.v))) return worst(...out, ask("I can't tell which program that runs."));
  // A program named by its path gets its own rule too (/bin/rm is rm); ./ls posing as ls asks.
  if (/[\\/]/.test(head.v)) out.push((LOOK.has(progName(head.v)) ? ask : review)(`That runs ${head.v} by its path, not a program I know.`));
  const name = progName(head.v), args = words.slice(1);
  const read = argPaths(name, args, ctx); // before the rule, which may move the shell (cd, source)
  const rule = programRule(name, args, part, ctx), ro = ctx.opts.readOnly ?? [];
  out.push(rule, ...read);
  if (ro.length && rule.level !== 'safe' && (ctx.cwd === null || inReadOnly(ctx.cwd, ctx.home, ro))) out.push(block(READ_ONLY_REASON));
  return worst(...out);
}

function redirects(part: Part, ctx: Ctx): Verdict[] {
  const out: Verdict[] = [];
  for (const r of part.redirects) {
    const t = r.target ? expandHome(r.target, ctx.home, ctx.win) : null;
    if (!t) continue;
    if (r.op.includes('<') && !r.op.includes('>')) { out.push(readPath(t, ctx, false)); continue; }
    if (!t.quoted && SINKS.test(t.v)) continue;
    if (t.vars || t.subst || t.glob) { out.push(worst(ask("That writes to a file whose name I can't see yet."), guessWrite(t, ctx))); continue; }
    if (ctx.cwd === null && !/^([/~]|[a-z]:[\\/])/i.test(t.v)) { out.push(ask("That writes to a file in a folder I can't tell.")); continue; }
    const abs = resolvePath(t.v, ctx.home, ctx.cwd ?? ctx.home);
    const exists = ctx.opts.exists ? ctx.opts.exists(abs) : undefined;
    const v = checkWrite(abs, ctx.home, { exists: exists ?? false, own: ctx.opts.own ?? null, readOnly: ctx.opts.readOnly ?? [] });
    if (v.level === 'block') out.push(v);
    else if (exists === undefined) out.push(ask(`Write to ${t.v}? I can't tell whether it already exists.`));
    else out.push(v);
  }
  return out;
}

/** With each variable or wildcard read as a plain name: if even that lands somewhere protected, it blocks. */
const plain = (v: string): string => v.replace(/\$\{?\w+\}?|\$\([^)]*\)|`[^`]*`|%\w+%|[*?]/g, 'x');
function guessWrite(t: Word, ctx: Ctx): Verdict {
  const abs = resolvePath(plain(t.v), ctx.home, ctx.cwd ?? ctx.home), v = checkWrite(abs, ctx.home, { readOnly: ctx.opts.readOnly ?? [] });
  return v.level === 'block' ? v : safe();
}

/** 'contents': a search that reads every file below, so a key file anywhere in the tree asks; 'visible' skips hidden ones (rg, ag). */
export type Depth = boolean | 'contents' | 'visible';
function treeRead(abs: string, ctx: Ctx, recursive: Depth): Verdict {
  const v = checkRead(abs, ctx.home, { recursive: !!recursive });
  if (typeof recursive === 'boolean' || v.level !== 'safe') return v;
  const hit = keyFileBelow(abs, ctx.home, ctx.opts.budget, recursive === 'contents');
  return hit === null ? v : ask(hit === undefined ? `${abs} has too many files for me to check it for keys first.` : `That reads every file in ${abs}, including ${hit}, which looks like it holds keys or passwords.`);
}

/** Read check for one path argument, expanding wildcards against the disk. */
export function readPath(w: Word, ctx: Ctx, recursive: Depth): Verdict {
  if (w.vars || w.subst) { const g = checkRead(resolvePath(plain(w.v), ctx.home, ctx.cwd ?? ctx.home), ctx.home); return g.level === 'block' ? g : ask("That uses a path I can't see yet."); }
  const raw = w.v.replace(/^@/, '').replace(/^file:\/\//i, '');
  if (!raw) return safe();
  if (ctx.cwd === null && !/^([/~]|[a-z]:[\\/])/i.test(raw)) return ask("That reads from a folder I can't tell.");
  if (/^[a-z]:(?![\\/])/i.test(raw) && ctx.win && !(ctx.cwd ?? '').toLowerCase().startsWith(raw.slice(0, 2).toLowerCase())) return ask(`${raw} is relative to another drive's folder, which I can't tell.`);
  const abs = resolvePath(raw, ctx.home, ctx.cwd ?? ctx.home);
  if (!w.glob) return treeRead(abs, ctx, recursive);
  if (/\[[:=.]/.test(abs)) return ask('That wildcard uses a character class I don\'t expand.');
  if (abs.includes('**')) return worst(checkRead(abs.replace(/\*\*\/?/g, ''), ctx.home), ask('That wildcard reaches into every folder below it.'));
  const found = expandGlob(abs, undefined, ctx.opts.budget);
  if (found === null) return ask('That wildcard matches too many files to check.');
  if (!found.length) return worst(checkRead(abs, ctx.home, { recursive: !!recursive }), ask("That wildcard matches nothing I can see, so I can't tell what it reads."));
  return worst(checkRead(abs.replace(/\/[^/]*[*?[][^/]*$/, ''), ctx.home), ...found.map((f) => treeRead(f, ctx, recursive)));
}

function argPaths(name: string, args: Word[], ctx: Ctx): Verdict[] {
  const paths = pathArgs(name, args, ctx.win);
  if (!paths) return [];
  const deep = isRecursive(name, args), recursive: Depth = deep && CONTENT_READERS.has(name) ? (seesHidden(name, args) ? 'contents' : 'visible') : deep;
  const out = paths.map((w) => readPath(expandHome(w, ctx.home, ctx.win), ctx, recursive));
  // With no folder named, a search reads the one it runs in (grep -r -e x, rg x).
  const named = /^(rg|ag|[ef]?grep)$/.test(name) ? searchOperands(name, args) : positionals(args, ctx.win);
  if (deep && !named.length) out.push(ctx.cwd === null ? ask("That searches a folder I can't tell.") : treeRead(ctx.cwd, ctx, recursive));
  return out;
}
