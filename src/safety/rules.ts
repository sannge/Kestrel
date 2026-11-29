// The rule for each kind of program: what it may do on its own, when it asks and when it never runs.
import fs from 'node:fs';
import nodePath from 'node:path';
import { ask, block, review, safe, worst, type Verdict } from './verdict.ts';
import { checkWrite, inHome, repoRoot, isUnc, inReadOnly, isBroad, isNoWritePath, READ_ONLY_REASON, realOf, resolvePath, slash } from './paths.ts';
import type { Part, Word } from './lexer.ts';
import { classifyCommand, readPath, type Ctx } from './command.ts';
import * as P from './programs.ts';

export const progName = (v: string): string => slash(v).split('/').pop()!.toLowerCase().replace(/\.(exe|com|bat|cmd|ps1)$/, '');
const isFlag = (v: string, win: boolean): boolean => /^-/.test(v) || (win && /^\/[a-z?][\w:-]{0,15}$/i.test(v));
/** Quotes don't hide a flag from the program (`"-rf"` is -rf); only words after `--` are positional whatever they look like. */
export const positionals = (args: Word[], win: boolean): Word[] => {
  const end = args.findIndex((a) => a.v === '--');
  return args.filter((a, i) => (end >= 0 && i > end) || (i !== end && !isFlag(a.v, win)));
};
const has = (args: Word[], re: RegExp): boolean => args.some((a) => re.test(a.v));
const lower = (args: Word[]) => args.map((a) => a.v.toLowerCase());

export function isRecursive(name: string, args: Word[]): boolean {
  return P.ALWAYS_RECURSIVE.has(name) || has(args, /^(-[a-zA-Z]*[rR][a-zA-Z]*|--recursive|\/s)$/);
}

/** Which arguments name files the program reads; `null` when none do (echo, which ...). */
export function pathArgs(name: string, args: Word[], win: boolean): Word[] | null {
  if ((P.READS_ARGS_NOT.has(name) && !(win && name === 'type')) || name === 'git' || P.SUB_LOOK[name] || P.VERSIONED.has(name) && args.every((a) => /^(-v|-V|--version|version)$/.test(a.v))) return null;
  const pos = [...positionals(args, win), ...args.filter((a) => /^--?[\w-]+=./.test(a.v)).map((a) => ({ ...a, v: a.v.slice(a.v.indexOf('=') + 1) })),
    ...args.flatMap((a) => { const m = /^(?:-\w*|[^@=]*=)@(.+)$/.exec(a.v); return m ? [{ ...a, v: m[1]!.replace(/;\w+=.*$/, '') }] : []; })]; // -d@file, -Fx=@file
  if (name === 'find') { const i = args.findIndex((a) => /^[-(!]/.test(a.v)); return (i < 0 ? args : args.slice(0, i)); }
  const patternFirst = ['grep', 'egrep', 'fgrep', 'rg', 'ag', 'sed', 'awk', 'gawk', 'jq'].includes(name) && !has(args, /^(-e|-f|--regexp|--file)/);
  return patternFirst ? pos.slice(1) : pos;
}

/** Targets a command changes: each must stay out of protected and read-only places. */
function targets(ws: Word[], ctx: Ctx, recursive: boolean): Verdict[] {
  return ws.map((w) => {
    if (w.vars || w.subst) return recursive ? block("That removes or changes a whole folder whose name I can't see.") : ask("That changes a path I can't see yet.");
    if (ctx.cwd === null && !/^([/~]|[a-z]:[\\/])/i.test(w.v)) return ask("That changes files in a folder I can't tell.");
    const abs = resolvePath(w.v, ctx.home, ctx.cwd ?? ctx.home), home = slash(ctx.home).toLowerCase(), a = abs.toLowerCase();
    if (isUnc(abs)) return ask(`${w.v} is on another computer's network share.`);
    if (inReadOnly(abs, ctx.home, ctx.opts.readOnly)) return block(READ_ONLY_REASON);
    if (recursive && (w.glob || isBroad(abs, ctx.home) || home.startsWith(a + '/') || a === home)) return block(`That would remove or change everything in ${w.v}.`);
    if (recursive && nodePath.posix.dirname(a) === home) return block(`${w.v} is one of your main folders; I never change it all at once.`);
    if (isNoWritePath(abs, ctx.home)) return block(`${w.v} is protected (keys, settings, startup files or the system).`);
    if (recursive && !inHome(abs, ctx.home)) return block(`That changes everything in ${w.v}, outside your home folder.`);
    // Changing a file that isn't there yet, or one in a project folder git can restore, is the middle tier.
    return (!fs.existsSync(abs) || repoRoot(nodePath.posix.dirname(abs)) ? review : ask)(`That changes ${w.v}.`);
  });
}

/** Whether a whole-tree command started here would reach a read-only folder (the folder itself, its repo, or below). */
function reachesReadOnly(ctx: Ctx, scope: string | null): boolean {
  const ro = ctx.opts.readOnly ?? [];
  if (!ro.length) return false;
  if (scope === null) return true;
  const dirs = ro.map((d) => realOf(resolvePath(d, ctx.home)).toLowerCase()), s = realOf(scope).toLowerCase();
  return dirs.some((d) => d === s || d.startsWith(s + '/') || s.startsWith(d + '/'));
}

const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const SED_PRINT = /^\s*((\d+|\$|\/[^/]*\/)(\s*,\s*(\d+|\$|\/[^/]*\/))?\s*)?p\s*$/;

export function programRule(name: string, args: Word[], part: Part, ctx: Ctx): Verdict {
  const pos = positionals(args, ctx.win), low = lower(args), win = ctx.win;
  if (P.NEVER.has(name) || /^mkfs/.test(name)) return block(`${name} changes the system, disks, keychains or background jobs, so I never run it.`);
  if (P.RUNS_PACKAGES.has(name) || (P.SUB_LOOK[name] || P.INSTALLERS.has(name)) && P.INSTALL.test(pos[0]?.v ?? '')) return ask(`That installs, removes or runs a downloaded package with ${name}.`);
  if (P.SHELLS.has(name)) {
    let i = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a.v));
    if (i >= 0 && args[i + 1]?.v === '--') i++;
    if (i >= 0 && args[i + 1]) return worst(review(`That runs a new ${name} shell.`), classifyCommand(args[i + 1]!.v, ctx.home, { ...ctx.opts, cwd: ctx.cwd ?? undefined, win }, ctx.depth + 1));
    return part.pipeIn ? block(`That pipes text straight into ${name}, running code nobody has read.`) : review(`That runs a ${name} script.`);
  }
  if (P.WIN_SHELLS.has(name)) {
    const line = low.join(' '), cmd = name === 'cmd';
    // PowerShell takes any unambiguous start of a parameter's name: -e, -enco and -EncodedCommand are all one.
    const opt = (a: string, full: string) => /^[-/][a-z]+$/.test(a) && full.startsWith(a.slice(1));
    if (low.some((a) => a === '-ec' || a === '/ec' || opt(a, 'encodedcommand'))) return block('That runs hidden (encoded) PowerShell.');
    if (/\b(iex|invoke-expression|downloadstring|downloadfile|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer)\b|-verb\s+runas/.test(line)) return block('That downloads and runs code.');
    if (part.pipeIn) return block(`That pipes text straight into ${name}, running code nobody has read.`);
    const c = low.findIndex((a) => (cmd ? /^[-/][ck]$/.test(a) : opt(a, 'command')));
    if (!cmd && c < 0 && !low.some((a) => opt(a, 'file'))) return ask(`That runs ${name} without -File or -Command, so I can't tell what it runs.`);
    if (c >= 0 && args[c + 1]) return worst(review(`That runs ${name}.`), classifyCommand(args.slice(c + 1).map((a) => a.v).join(' '), ctx.home, { ...ctx.opts, cwd: ctx.cwd ?? undefined, win: name === 'cmd' || win }, ctx.depth + 1));
    return review(`That runs ${name}.`);
  }
  if (P.INTERPRETERS.has(name)) {
    if (part.pipeIn && !['awk', 'gawk'].includes(name)) return block(`That pipes text straight into ${name}, running code nobody has read.`);
    if (P.VERSIONED.has(name) && args.length && args.every((a) => /^(-v|-V|--version)$/.test(a.v))) return safe();
    return review(`That runs ${name} code.`);
  }
  switch (name) {
    case 'reg': return /^(delete|add|import|restore|load|unload|copy|save|export)$/.test(low[0] ?? '') ? block('That changes the Windows registry.') : review('That reads the Windows registry.');
    case 'schtasks': return has(args, /^\/(create|change|run|delete)$/i) ? block('That changes scheduled tasks.') : review('That lists scheduled tasks.');
    case 'systemctl': return low.some((a) => /^(enable|start|restart|stop|disable|mask|unmask|link|edit|reload|isolate|kill|set-property|daemon-reload|preset|revert)$/.test(a)) ? block('That starts, stops or installs a background service.') : review('That asks systemd about services.');
    case 'diskutil': return /^(erase|partition|zero|secure|reformat|apfs|unmount|eject|repair|resize|split|merge|cs|ar|mount)/.test(low[0] ?? '') ? block('That changes a disk.') : review('That reads disk details.');
    case 'dd': return has(args, /^of=\/dev\//) ? block('That writes straight onto a disk.') : ask('dd copies raw data.');
    case 'kill': return pos.some((a) => /^(-1|0|1)$/.test(a.v)) || has(args, /^-1$/) && args.length > 1 ? block('That stops every process, or the system itself.') : ask('That stops a program.');
    case 'killall': case 'pkill': case 'taskkill': return low.some((a) => P.CRITICAL_PROCS.has(a)) ? block('That stops part of the desktop itself.') : ask('That stops a program.');
    case 'chmod': case 'chown': case 'chgrp': case 'icacls': case 'takeown': case 'attrib':
      return worst(ask(`That changes who can use ${pos.at(-1)?.v ?? 'a file'}.`), ...targets(name === 'chmod' || name === 'chown' || name === 'chgrp' ? pos.slice(1) : pos, ctx, has(args, /^(-R|--recursive|\/t|\/s)$/i)));
    case 'mv': case 'move': case 'ren': case 'rename': case 'move-item':
      return worst(review('That moves or renames files.'), ...targets([...pos, ...dirArgs(name, args)], ctx, false), ...pos.slice(0, -1).map((w) => {
        const abs = resolvePath(w.v, ctx.home, ctx.cwd ?? ctx.home), h = slash(ctx.home).toLowerCase(), a = abs.toLowerCase();
        return isBroad(abs, ctx.home) || h === a || h.startsWith(a + '/') || (nodePath.posix.dirname(a) === h && isDir(abs)) ? block(`That moves ${w.v}, one of your main folders.`) : safe();
      }));
    case 'cp': case 'copy': case 'xcopy': case 'robocopy': case 'ditto': case 'rsync': case 'scp': case 'tar': case 'zip': case '7z': case 'unzip': case 'ln': case 'install': {
      const dest = name === 'tar' || name === 'zip' || name === '7z' || name === 'unzip' ? [] : pos.slice(-1);
      const extract = (name === 'tar' && has(args, /^(-?[a-zA-Z]*x[a-zA-Z]*|--extract|--get)$/)) || name === 'unzip' || (name === '7z' && /^[xe]$/.test(pos[0]?.v ?? ''));
      if (extract && reachesReadOnly(ctx, ctx.cwd)) return block(READ_ONLY_REASON);
      // scp, rsync and any host:path send files to (or fetch them from) another computer.
      const remote = name === 'scp' || name === 'rsync' || pos.some((a) => /^([^\s/@]+@)?[a-z0-9][\w.-]+:/i.test(a.v));
      return worst(review(`That ${name === 'tar' || name === 'zip' ? 'packs or unpacks' : 'copies'} files.`), remote ? ask(`That copies files to or from another computer with ${name}.`) : safe(),
        extract ? ask('That unpacks an archive, which can write files anywhere it names.') : safe(), ...targets([...dest, ...dirArgs(name, args)], ctx, false));
    }
    case 'mkdir': case 'md': return worst(...pos.map((w) => {
      if (w.vars || w.subst) return review("That makes a folder whose name I can't see yet.");
      const abs = resolvePath(w.v, ctx.home, ctx.cwd ?? ctx.home);
      if (inReadOnly(abs, ctx.home, ctx.opts.readOnly)) return block(READ_ONLY_REASON);
      if (isNoWritePath(abs, ctx.home)) return block(`${w.v} is protected, so I won't make folders there.`);
      const v = checkWrite(abs, ctx.home, {});
      return v.level === 'safe' ? safe() : review(`Make the folder ${w.v}?`);
    }));
    case 'touch': case 'tee': case 'truncate': case 'new-item': case 'set-content': case 'out-file':
      return worst(review(`That writes to ${pos[0]?.v ?? 'a file'}.`), ...targets(pos, ctx, false));
    case 'cd': case 'pushd': case 'chdir': case 'set-location': case 'popd': {
      const t = pos[0];
      if (part.pipeIn || part.pipeOut) { ctx.cwd = null; return safe(); } // a pipeline stage may run in its own shell
      if (!t) { ctx.cwd = name === 'popd' ? null : resolvePath('~', ctx.home); return safe(); }
      if (t.vars || t.subst) { ctx.cwd = null; return safe(); }
      if (ctx.cwd === null && !/^([/~]|[a-z]:[\\/])/i.test(t.v)) return safe();
      const abs = resolvePath(t.v, ctx.home, ctx.cwd ?? ctx.home);
      ctx.cwd = ctx.opts.exists && !ctx.opts.exists(abs) ? null : abs; // a failed cd leaves the shell somewhere I can't tell
      return readPath({ ...t, v: abs }, ctx, false);
    }
    case 'eval': case 'source': case '.': case 'exec': return review(`${name} runs text as commands.`);
    case 'open': case 'xdg-open': case 'explorer': case 'invoke-item': case 'ii': return review('That opens an app or file.');
    case 'sed': return has(args, /^-n$/) && !has(args, P.CHANGING_FLAGS.sed!) && SED_PRINT.test(pos[0]?.v ?? '') ? safe() : (has(args, /^(-i.*|--in-place(=.*)?)$/) ? ask : review)('That sed command edits or runs something.');
    case 'uniq': case 'xxd': if (pos.length > 1) return ask(`${name} with two files writes the second.`); break;
    case 'sysctl': if (pos.some((a) => a.v.includes('='))) return ask('That changes a kernel setting.'); break;
    case 'git': return gitRule(args, ctx);
    case 'find': if (has(args, P.CHANGING_FLAGS.find!)) return reachesReadOnly(ctx, findScope(args, ctx)) ? block(READ_ONLY_REASON) : ask('That find command deletes files or runs something.'); break;
    case 'date': if (has(args, P.CHANGING_FLAGS.date!) || pos.length) return ask('That sets the clock.'); break;
    case 'hostname': if (pos.length) return ask('That renames this computer.'); break;
  }
  if (P.DELETERS.has(name)) return worst(ask(`That deletes ${pos.map((w) => w.v).join(', ') || 'files'}.`), ...targets(pos, ctx, isRecursive(name, args) || name === 'rd' && has(args, /^\/s$/i)));
  // A plain download is the middle tier; sending data, logging in elsewhere or opening a raw connection asks.
  if (P.NETWORK.has(name)) return (P.FETCHERS.has(name) && !has(args, P.UPLOAD) && !has(args, P.PS_UPLOAD) ? review : ask)(`That connects to the network with ${name}.`);
  if (P.SUB_LOOK[name]) { const sub = pos[0]?.v.toLowerCase(); return sub && P.SUB_LOOK[name].has(sub) ? safe() : review(`That ${name} command changes something.`); }
  if (P.VERSIONED.has(name) && args.length && args.every((a) => /^(-v|-V|--version|version)$/.test(a.v))) return safe();
  if (P.LOOK.has(name)) {
    const re = P.CHANGING_FLAGS[name];
    return re && has(args, re) ? ask(`That ${name} option writes files or runs another program.`) : safe();
  }
  if (P.BUILDERS.has(name)) return review(`That builds or runs the project with ${name}.`);
  return ask(`${name} isn't a program I know.`);
}

/** Folders named by -t, -C or -d that a copy or unpack writes into. */
function dirArgs(name: string, args: Word[]): Word[] {
  const re = P.DIR_FLAGS[name];
  if (!re) return [];
  return args.flatMap((a, i) => {
    const m = /^(--[\w-]+)=(.+)$/.exec(a.v);
    if (m) return re.test(m[1]!) ? [{ ...a, v: m[2]! }] : [];
    return re.test(a.v) && args[i + 1] ? [args[i + 1]!] : [];
  });
}

function findScope(args: Word[], ctx: Ctx): string | null {
  const first = args.find((a) => !/^[-(!]/.test(a.v));
  return first ? resolvePath(first.v, ctx.home, ctx.cwd ?? ctx.home) : ctx.cwd;
}

/** Git subcommands outside the looking ones may read the files they name (diff --no-index, add, apply ...). */
function gitRule(args: Word[], ctx: Ctx): Verdict {
  const i = args.findIndex((a) => !/^-/.test(a.v)), sub = args[i]?.v ?? '';
  const named = P.GIT_LOOK.has(sub) ? [] : positionals(args.filter((_, j) => !/^(-m|--message)$/.test(args[j - 1]?.v ?? '')), ctx.win).slice(i === 0 ? 1 : 0);
  return worst(gitSub(args, ctx), has(args, /^--no-index$/) ? ask('git --no-index compares any two files, outside the repository too.') : safe(), ...named.map((w) => readPath(w, ctx, false)));
}

function gitSub(args: Word[], ctx: Ctx): Verdict {
  if (has(args, P.CHANGING_FLAGS.git!)) return ask('That git option writes files or runs another program.');
  const i = args.findIndex((a) => !/^-/.test(a.v));
  if (i !== 0) return review('That git command changes where or how git runs.');
  const sub = args[0]!.v, rest = args.slice(1), pos = positionals(rest, ctx.win);
  if (/^(reset|clean|checkout|restore|stash|rm|switch|merge|rebase|pull|apply|am|cherry-pick|revert)$/.test(sub) && reachesReadOnly(ctx, ctx.cwd === null ? null : repoRoot(ctx.cwd) ?? ctx.cwd)) return block(READ_ONLY_REASON);
  // Throwing work away or rewriting history asks; ordinary commits, fetches and pushes are the middle tier.
  if (P.GIT_DESTROY.test(sub) || P.GIT_DESTROY_IF[sub] && has(rest, P.GIT_DESTROY_IF[sub]) || sub === 'push' && has(rest, /^(-f|--force|--force-with-lease(=.*)?|--force-if-includes|--mirror|--delete|-d|--prune)$|^\+/)) return ask(`That git ${sub} can throw away work or rewrite history.`);
  if (!P.GIT_LOOK.has(sub)) return review(`git ${sub} changes the repository or shows file contents through other programs.`);
  if (has(rest, P.GIT_CHANGE_ARGS)) return ask(`That git ${sub} command changes the repository.`);
  if ((sub === 'branch' || sub === 'tag') && pos.length && !has(rest, /^(-l|--list|-a|--all|-r|--remotes|--contains|--merged|--no-merged|--points-at)$/)) return review(`That makes a new ${sub}.`);
  if (sub === 'remote' && pos.length) return ask('That git remote command changes or contacts remotes.');
  return safe();
}
