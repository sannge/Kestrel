// The rule for each kind of program: what it may do on its own, when it asks and when it never runs.
import fs from 'node:fs';
import nodePath from 'node:path';
import { ask, block, review, safe, worst, type Verdict } from './verdict.ts';
import { checkRead, checkWrite, inHome, isDir, onDisk, repoRoot, isUnc, inReadOnly, isBroad, isNoWritePath, onPath, protectedBelow, READ_ONLY_REASON, realOf, resolvePath, slash } from './paths.ts';
import type { Part, Word } from './lexer.ts';
import { classifyCommand, readPath, type Ctx } from './command.ts';
import { fetchWrites } from './fetch.ts';
import { inlineRisk, sedRisk } from './inline.ts';
import { archive } from './archive.ts';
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
  return P.ALWAYS_RECURSIVE.has(name) || has(args, /^(-[a-zA-Z]*[rR][a-zA-Z]*|--recursive|\/s)$/) || name === 'cp' && has(args, /^(-[a-zA-Z]*a[a-zA-Z]*|--archive)$/)
    || /^(xcopy|robocopy)$/.test(name) && has(args, /^\/(e|mir)$/i)
    || /^[ef]?grep$/.test(name) && args.some((a, i) => /^(--directories=|-d)recurse$/.test(a.v) || /^(-d|--directories)$/.test(a.v) && args[i + 1]?.v === 'recurse');
}

/** Which arguments name files the program reads; `null` when none do (echo, which ...). */
export function pathArgs(name: string, args: Word[], win: boolean): Word[] | null {
  if ((P.READS_ARGS_NOT.has(name) && !(win && name === 'type')) || name === 'git' || P.SUB_LOOK[name] || P.VERSIONED.has(name) && args.every((a) => /^(-v|-V|--version|version)$/.test(a.v))) return null;
  const named = positionals(args, win), dest = COPIES.has(name) && !dirArgs(name, args).length && named.length > 1; // a copy's destination is written, not read
  const pos = [...(dest ? named.slice(0, -1) : named), ...args.filter((a) => /^--?[\w-]+=./.test(a.v)).map((a) => ({ ...a, v: a.v.slice(a.v.indexOf('=') + 1) })),
    ...args.flatMap((a) => { const m = /^(?:-\w*|[^@=]*=)@(.+)$/.exec(a.v); return m ? [{ ...a, v: m[1]!.replace(/;\w+=.*$/, '') }] : []; })]; // -d@file, -Fx=@file
  if (name === 'find') { const i = args.findIndex((a) => /^[-(!]/.test(a.v)); return (i < 0 ? args : args.slice(0, i)); }
  const patternFirst = ['grep', 'egrep', 'fgrep', 'rg', 'ag', 'sed', 'awk', 'gawk', 'jq', 'findstr'].includes(name) && !has(args, /^(-e|-f|--regexp|--file|\/[cCgG]:)/);
  return patternFirst ? pos.slice(1) : pos;
}

const COPIES = new Set(['cp', 'copy', 'xcopy', 'robocopy', 'ditto', 'rsync', 'scp', 'ln', 'install', 'mv', 'move']);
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
    if (onPath(abs, ctx.home)) return ask(`${w.v} is in a folder on your PATH, where a new file can stand in for a real program.`);
    // Straight into home, or into a repository's own .git folder, where git keeps the settings that can run programs.
    if (a === home || /(^|\/)\.git(\/|$)/.test(a)) return ask(`That changes ${w.v} directly.`);
    // Changing a file that isn't there yet, or one in a project folder git can restore, is the middle tier.
    return (!onDisk(abs) || repoRoot(nodePath.posix.dirname(abs)) ? review : ask)(`That changes ${w.v}.`);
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

const SED_PRINT = /^\s*((\d+|\$|\/[^/]*\/)(\s*,\s*(\d+|\$|\/[^/]*\/))?\s*)?p\s*$/;

export function programRule(name: string, args: Word[], part: Part, ctx: Ctx): Verdict {
  const pos = positionals(args, ctx.win), low = lower(args), win = ctx.win;
  if (P.NEVER.has(name) || /^mkfs/.test(name)) return block(`${name} changes the system, disks, keychains or background jobs, so I never run it.`);
  const runsPkg = /^(npm|pnpm|yarn|bun)$/.test(name) && (/^(exec|x|create|explore)$/.test(pos[0]?.v ?? '') || pos[0]?.v === 'init' && !!pos[1]); // npm init vite runs create-vite
  const bareYarn = name === 'yarn' && !pos.length && !has(args, /^(-v|--version|-h|--help)$/); // plain yarn installs, running each package's scripts
  if (P.RUNS_PACKAGES.has(name) || runsPkg || bareYarn || name === 'dotnet' && /^(tool|workload|nuget)$/.test(pos[0]?.v ?? '') || (P.SUB_LOOK[name] || P.INSTALLERS.has(name)) && P.INSTALL.test(pos[0]?.v ?? '')) return ask(`That installs, removes or runs a downloaded package with ${name}.`);
  if (P.SHELLS.has(name)) {
    let i = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a.v));
    if (i >= 0 && args[i + 1]?.v === '--') i++;
    if (i >= 0 && args[i + 1]) return worst(review(`That runs a new ${name} shell.`), nested(args[i + 1]!.v, ctx, win));
    return part.pipeIn ? block(`That pipes text straight into ${name}, running code nobody has read.`) : review(`That runs a ${name} script.`);
  }
  if (P.WIN_SHELLS.has(name)) {
    const line = low.join(' '), cmd = name === 'cmd';
    // PowerShell takes any unambiguous start of a parameter's name: -e, -enco and -EncodedCommand are all one.
    const opt = (a: string, full: string) => /^[-/][a-z]+$/.test(a) && full.startsWith(a.slice(1));
    if (low.some((a) => a === '-ec' || a === '/ec' || opt(a, 'encodedcommand'))) return block('That runs hidden (encoded) PowerShell.');
    if (/\b(iex|invoke-expression|downloadstring|downloadfile|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer)\b|-verb\s+runas/.test(line)) return block('That downloads and runs code.');
    if (part.pipeIn) return block(`That pipes text straight into ${name}, running code nobody has read.`);
    // cmd takes /c, /k or /r with the command joined straight on (cmd /c"rd /s /q x").
    const c = low.findIndex((a) => (cmd ? /^[-/][ckr]/.test(a) : opt(a, 'command')));
    if (!cmd && c < 0 && !low.some((a) => opt(a, 'file'))) return ask(`That runs ${name} without -File or -Command, so I can't tell what it runs.`);
    if (cmd && c < 0 && args.length) return ask("That runs cmd with switches I can't follow, so I can't tell what it runs.");
    const inner = c < 0 ? [] : [...(cmd && args[c]!.v.length > 2 ? [args[c]!.v.slice(2)] : []), ...args.slice(c + 1).map((a) => a.v)];
    if (inner.length) return worst(review(`That runs ${name}.`), nested(inner.join(' '), ctx, name === 'cmd' || win));
    return review(`That runs ${name}.`);
  }
  if (P.INTERPRETERS.has(name)) {
    if (part.pipeIn && !['awk', 'gawk'].includes(name)) return block(`That pipes text straight into ${name}, running code nobody has read.`);
    if (P.VERSIONED.has(name) && args.length && args.every((a) => /^(-v|-V|--version)$/.test(a.v))) return safe();
    const m = /^python/.test(name) ? args.findIndex((a) => /^-m/.test(a.v)) : -1, mod = m < 0 ? '' : args[m]!.v.slice(2) || args[m + 1]?.v || '';
    if (/^(http\.server|SimpleHTTPServer)$/.test(mod) || name === 'php' && has(args, /^-S/)) return ask('That serves files to other computers on the network.');
    if (/^pip3?$/.test(mod)) return worst(review(`That runs ${name} code.`), programRule('pip', args.slice(m + (args[m]!.v.length > 2 ? 1 : 2)), part, ctx));
    if (/^(deno|bun)$/.test(name) && pos.some((a) => /^(https?|npm|jsr):/i.test(a.v))) return ask(`That runs code ${name} downloads straight from the internet.`);
    const gawkInPlace = /^g?awk$/.test(name) && args.some((a, i) => /^(-i|--include)$/.test(a.v) && /inplace/.test(args[i + 1]?.v ?? '') || /^(-i|--include=)inplace/.test(a.v));
    if ((name === 'perl' || name === 'ruby') && has(args, /^-[a-zA-Z]*i/) || gawkInPlace) return worst(review(`That edits files in place with ${name}.`), ...targets(pos, ctx, false));
    const risk = inlineRisk(name, args);
    return risk ? ask(risk) : review(`That runs ${name} code.`);
  }
  if (name === 'iex' || name === 'invoke-expression') return (part.pipeIn ? block : ask)('That runs text as PowerShell code.');
  if (P.SETTERS.has(name)) return worst(...args.map((a) => (P.HIJACK.test(a.v) ? ask(`That sets ${a.v.split('=')[0]}, which can change what later commands run.`) : safe())));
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
      return worst(review('That moves or renames files.'), ...targets([...pos, ...landing(name, pos, args, ctx)], ctx, false), ...pos.slice(0, -1).map((w) => {
        const abs = resolvePath(w.v, ctx.home, ctx.cwd ?? ctx.home), h = slash(ctx.home).toLowerCase(), a = abs.toLowerCase();
        return isBroad(abs, ctx.home) || h === a || h.startsWith(a + '/') || (nodePath.posix.dirname(a) === h && isDir(abs)) ? block(`That moves ${w.v}, one of your main folders.`) : safe();
      }));
    case 'cp': case 'copy': case 'xcopy': case 'robocopy': case 'ditto': case 'rsync': case 'scp': case 'tar': case 'zip': case '7z': case 'unzip': case 'ln': case 'install': {
      const dest = name === 'tar' || name === 'zip' || name === '7z' || name === 'unzip' ? [] : pos.slice(-1);
      const extract = (name === 'tar' && has(args, /^(-?[a-zA-Z]*x[a-zA-Z]*|--extract|--get)$/)) || name === 'unzip' || (name === '7z' && /^[xe]$/.test(pos[0]?.v ?? ''));
      if (extract && reachesReadOnly(ctx, ctx.cwd)) return block(READ_ONLY_REASON);
      // scp, rsync and any host:path send files to (or fetch them from) another computer.
      const remote = name === 'scp' || name === 'rsync' || pos.some((a) => /^([^\s/@]+@)?[a-z0-9][\w.-]+:/i.test(a.v)), ar = archive(name, args, pos);
      // robocopy /MIR and /PURGE delete what the source lacks, /MOVE deletes the source; an archive may delete what it packs.
      const gone = name === 'robocopy' && has(args, /^\/(mir|purge|mov|move)$/i) ? pos : ar.deletes ? ar.srcs : [];
      return worst(review(`That ${name === 'tar' || name === 'zip' ? 'packs or unpacks' : name === 'ln' ? 'links' : 'copies'} files.`), remote ? ask(`That copies files to or from another computer with ${name}.`) : safe(),
        extract ? ask('That unpacks an archive, which can write files anywhere it names.') : safe(), ...targets(dest.length ? landing(name, pos, args, ctx) : dirArgs(name, args), ctx, false),
        ...(name === 'ln' ? linkSources(pos, args, ctx) : []), dest.length ? intoTree(name, pos, args, ctx) : safe(), ...targets(ar.writes, ctx, false),
        ar.unsure ? ask(`That ${name} option runs another program or packs the files a list names.`) : safe(), ...(gone.length ? [ask(`That ${name} command deletes files.`), ...targets(gone, ctx, true)] : []));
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
      if (name === 'new-item' && has(args, /^(symboliclink|junction|hardlink)$/i)) return ask('That makes a link, which can open a protected folder under another name.');
      return worst(review(`That writes to ${pos[0]?.v ?? 'a file'}.`), ...targets(pos, ctx, false));
    case 'cd': case 'pushd': case 'chdir': case 'set-location': case 'popd': {
      const t = pos[0];
      if (part.pipeIn || part.pipeOut || has(args, /^(-|[+-]\d+)$/)) { ctx.cwd = null; return safe(); } // a pipeline stage may run in its own shell; cd - and pushd +1 go back
      if (!t) { ctx.cwd = name === 'popd' ? null : resolvePath('~', ctx.home); return safe(); }
      if (t.vars || t.subst) { ctx.cwd = null; return safe(); }
      if (ctx.cwd === null && !/^([/~]|[a-z]:[\\/])/i.test(t.v)) return safe();
      const abs = resolvePath(t.v, ctx.home, ctx.cwd ?? ctx.home);
      ctx.cwd = ctx.opts.exists && !ctx.opts.exists(abs) ? null : abs; // a failed cd leaves the shell somewhere I can't tell
      return readPath({ ...t, v: abs }, ctx, false);
    }
    // eval runs its text in this shell: checked like bash -c, and a cd inside it moves the shell somewhere I don't follow.
    case 'eval': { const v = args.length ? nested(args.map((a) => a.v).join(' '), ctx, win) : safe(); ctx.cwd = null; return worst(review('eval runs text as commands.'), v); }
    case 'source': case '.': case 'exec': return review(`${name} runs text as commands.`);
    case 'open': case 'xdg-open': case 'explorer': case 'invoke-item': case 'ii': return review('That opens an app or file.');
    case 'sed': if (sedRisk(args)) return ask('That sed script runs a command, or reads or writes a file it names.'); return has(args, /^-n$/) && !has(args, P.CHANGING_FLAGS.sed!) && SED_PRINT.test(pos[0]?.v ?? '') ? safe() : (has(args, /^(-i.*|--in-place(=.*)?)$/) ? ask : review)('That sed command edits or runs something.');
    case 'uniq': case 'xxd': if (pos.length > 1) return ask(`${name} with two files writes the second.`); break;
    case 'sysctl': if (pos.some((a) => a.v.includes('='))) return ask('That changes a kernel setting.'); break;
    case 'git': return gitRule(args, ctx);
    case 'find': if (has(args, P.CHANGING_FLAGS.find!)) return reachesReadOnly(ctx, findScope(args, ctx)) ? block(READ_ONLY_REASON) : ask('That find command deletes files or runs something.'); break;
    case 'date': if (has(args, P.CHANGING_FLAGS.date!) || pos.length) return ask('That sets the clock.'); break;
    case 'hostname': if (pos.length) return ask('That renames this computer.'); break;
    // ps e (BSD style) and ps -E show each program's environment, Kestrel's own keys included.
    case 'ps': if (args.some((a, i) => !/^-[a-zA-Z]*[oOpPuUtTgGCqkN]$/.test(args[i - 1]?.v ?? '') && (/^[a-zA-Z]*e[a-zA-Z]*$/.test(a.v) || /^-[a-zA-Z]*E/.test(a.v)))) return block("That shows other programs' environment, which holds keys."); break;
  }
  if (P.DELETERS.has(name)) return worst(ask(`That deletes ${pos.map((w) => w.v).join(', ') || 'files'}.`), ...targets(pos, ctx, isRecursive(name, args) || name === 'rd' && has(args, /^\/s$/i)));
  // A plain download is the middle tier; sending data, logging in elsewhere or opening a raw connection asks.
  if (P.NETWORK.has(name)) {
    const { files, unsure, sends } = fetchWrites(name, args);
    return worst((P.FETCHERS.has(name) && !sends ? review : ask)(`That connects to the network with ${name}.`), ...unsure, ...targets(files, ctx, false));
  }
  if (P.SUB_LOOK[name]) {
    const sub = pos[0]?.v.toLowerCase();
    if (name === 'defaults' && !P.SUB_LOOK.defaults!.has(sub ?? '') || /^(config|set|get|token|services|ruby|sh|irb|bundle)$/.test(sub ?? '')) return ask(`That ${name} ${sub} changes settings or services, or runs code.`);
    if (name === 'defaults' && pos[1] && /[\\/]/.test(pos[1].v)) return worst(safe(), readPath(pos[1], ctx, false)); // defaults read ~/Library/x reads that file
    return sub && P.SUB_LOOK[name].has(sub) ? safe() : review(`That ${name} command changes something.`); }
  if (P.VERSIONED.has(name) && args.length && args.every((a) => /^(-v|-V|--version|version)$/.test(a.v))) return safe();
  if (P.LOOK.has(name)) {
    const re = P.CHANGING_FLAGS[name];
    return re && has(args, re) ? ask(`That ${name} option writes files or runs another program.`) : safe();
  }
  if (name === 'go' && pos[0]?.v === 'run' && pos.some((a) => a.v.includes('@'))) return ask('That downloads a Go module and runs it.');
  if (P.BUILDERS.has(name)) return review(`That builds or runs the project with ${name}.`);
  return ask(`${name} isn't a program I know.`);
}

/** A command line inside this one (bash -c, cmd /c, eval), checked from the same folder, or from an unknown one. */
const nested = (line: string, ctx: Ctx, win: boolean): Verdict => classifyCommand(line, ctx.home, { ...ctx.opts, cwd: ctx.cwd, win }, ctx.depth + 1);

/** Where a copy, move or link lands: the destination, or each source's own name inside it when the destination is a folder. */
function landing(name: string, pos: Word[], args: Word[], ctx: Ctx): Word[] {
  const t = dirArgs(name, args), one = name === 'ln' && pos.length === 1 && !t.length;
  const dirs = t.length ? t : one ? [{ ...pos[0]!, v: '.', vars: false, subst: false, glob: false }] : pos.slice(-1), srcs = t.length || one ? pos : pos.slice(0, -1);
  return dirs.flatMap((d) => {
    const real = !d.vars && !d.subst && isDir(resolvePath(d.v, ctx.home, ctx.cwd ?? ctx.home)), into = t.length || one || real || /[\\/]$/.test(d.v);
    const made = into ? srcs.map((s) => ({ ...d, v: nodePath.posix.join(slash(d.v), nodePath.posix.basename(slash(s.v))), vars: d.vars || s.vars || s.glob, subst: d.subst || s.subst })) : [];
    return real && made.length ? made : [d, ...made]; // an existing folder isn't itself changed, only what lands in it
  });
}
/** A copy that pours a folder's contents into one that holds startup files or settings asks, since I can't see the names it brings. */
function intoTree(name: string, pos: Word[], args: Word[], ctx: Ctx): Verdict {
  const t = dirArgs(name, args), dirs = t.length ? t : pos.slice(-1);
  const pours = isRecursive(name, args) || pos.slice(0, -1).some((s) => /(^|[\\/])\.?$|[\\/]$/.test(s.v)) || /^(rsync|ditto|robocopy|xcopy)$/.test(name);
  if (!pours) return safe();
  const at = (d: Word) => resolvePath(d.v, ctx.home, ctx.cwd ?? ctx.home), hit = dirs.find((d) => !d.vars && !d.subst && (protectedBelow(at(d), ctx.home) || onPath(`${at(d)}/x`, ctx.home)));
  return hit ? ask(`That copies a whole folder into ${hit.v}, which holds startup files, settings or programs on your PATH.`) : safe();
}
/** What a link points at is read through the link later, so it is checked like a read of everything in it. */
function linkSources(pos: Word[], args: Word[], ctx: Ctx): Verdict[] {
  const t = dirArgs('ln', args)[0], srcs = t || pos.length === 1 ? pos : pos.slice(0, -1), link = t ? t.v : pos.length === 1 ? '.' : pos.at(-1)!.v;
  const soft = has(args, /^(-[a-zA-Z]*s[a-zA-Z]*|--symbolic)$/), base = resolvePath(link, ctx.home, ctx.cwd ?? ctx.home);
  return srcs.flatMap((s) => [readPath(s, ctx, true), // a relative symlink target is relative to the link's own folder
    ...(soft && !s.vars && !/^([/~]|[a-z]:[\\/])/i.test(s.v) ? [checkRead(nodePath.posix.join(isDir(base) ? base : nodePath.posix.dirname(base), slash(s.v)), ctx.home, { recursive: true })] : [])]);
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
  const rev = (w: Word): Word => (ctx.win && /^[a-z]:[\\/]/i.test(w.v) ? w : { ...w, v: w.v.replace(/^(:\d:|[^:/\\]*:)(?!\/\/)/, '') }); // HEAD:.env is the file .env
  const out = sub === 'archive' ? args.flatMap((a, j) => (a.v === '-o' && args[j + 1] ? [args[j + 1]!] : /^-o./.test(a.v) ? [{ ...a, v: a.v.slice(2) }] : [])) : sub === 'bundle' && named[0]?.v === 'create' ? named.slice(1, 2) : [];
  const url = (w: Word) => /:\/\/|^[^\s/@]+@[\w.-]+:|^[\w.-]{2,}:(?![\\/])/.test(w.v), val = (...opts: string[]) => args.flatMap((a, j) => {
    const eq = a.v.indexOf('='), o = eq > 0 ? a.v.slice(0, eq) : a.v;
    return !opts.includes(o) ? [] : eq > 0 ? [{ ...a, v: a.v.slice(eq + 1) }] : args[j + 1] ? [args[j + 1]!] : [];
  });
  // clone, worktree add, mv and checkout-index --prefix write files where they're told, startup folders included; tag -F reads its file.
  const into = [...(sub === 'clone' ? named.filter((w) => !url(w)) : sub === 'worktree' && named[0]?.v === 'add' ? named.slice(1) : sub === 'mv' ? named : []), ...val('--prefix', '--separate-git-dir')];
  if (into.length > 8) return worst(gitSub(args, ctx), ask(`That git ${sub} names more places to write than I check one by one.`));
  // -C and --work-tree name the tree git adds, stashes or cleans: home, or a folder holding keys, would go into a commit or a stash whole.
  const trees: Word[] = [];
  for (let k = 0; args[k] && /^-/.test(args[k]!.v); k += /^(-C|--work-tree|--git-dir|--namespace)$/.test(args[k]!.v) ? 2 : 1) {
    const o = args[k]!.v;
    if (/^(-C|--work-tree)$/.test(o) && args[k + 1]) trees.push(args[k + 1]!); else if (o.startsWith('--work-tree=')) trees.push({ ...args[k]!, v: o.slice(12) });
  }
  const scope = trees.map((w) => (w.vars || w.subst || checkRead(resolvePath(w.v, ctx.home, ctx.cwd ?? ctx.home), ctx.home, { recursive: true }).level !== 'safe' ? ask(`That points git at ${w.v}, which holds keys or every app's data.`) : safe()));
  return worst(gitSub(args, ctx), ...scope, ...val('-F', '--file').map((w) => readPath(w, ctx, false)), ...targets(into, ctx, false), ...into.map((w) => {
    const at = resolvePath(w.v, ctx.home, ctx.cwd ?? ctx.home);
    return !w.vars && !w.subst && (protectedBelow(at, ctx.home) || onPath(`${at}/x`, ctx.home)) ? ask(`That fills ${w.v}, which holds startup files, settings or programs on your PATH.`) : safe();
  }), has(args, /^--no-index$/) ? ask('git --no-index compares any two files, outside the repository too.') : safe(), ...named.map((w) => readPath(rev(w), ctx, false)), ...targets(out, ctx, false));
}

function gitSub(args: Word[], ctx: Ctx): Verdict {
  if (has(args, P.CHANGING_FLAGS.git!)) return ask('That git option writes files or runs another program.');
  const i = args.findIndex((a) => !/^-/.test(a.v));
  if (i !== 0) { // -C dir, --git-dir and the like come first: the subcommand after them gets its own rule, run somewhere else
    let k = 0;
    while (args[k] && /^-/.test(args[k]!.v)) k += /^(-C|--git-dir|--work-tree|--namespace)$/.test(args[k]!.v) ? 2 : 1;
    return worst(review('That git command changes where or how git runs.'), args[k] ? gitSub(args.slice(k), { ...ctx, cwd: null }) : safe());
  }
  const sub = args[0]!.v, rest = args.slice(1), pos = positionals(rest, ctx.win);
  if (/^credential/.test(sub)) return block('That git command reads or changes your saved passwords.');
  if (/^(clone|ls-remote)$/.test(sub) && has(rest, /^-u/)) return ask('That git option runs another program.');
  if (/^(send-email|imap-send|daemon|instaweb)$/.test(sub) || sub === 'push' && has(rest, /:\/\/|^[^\s/@=]+@[\w.-]+:|^--repo/)) return ask(`That git ${sub} sends or serves the repository to another computer.`);
  if (/^(reset|clean|checkout|restore|stash|rm|switch|merge|rebase|pull|apply|am|cherry-pick|revert)$/.test(sub) && reachesReadOnly(ctx, ctx.cwd === null ? null : repoRoot(ctx.cwd) ?? ctx.cwd)) return block(READ_ONLY_REASON);
  // Throwing work away or rewriting history asks; ordinary commits, fetches and pushes are the middle tier.
  if (P.GIT_DESTROY.test(sub) || P.GIT_DESTROY_IF[sub] && has(rest, P.GIT_DESTROY_IF[sub]) || sub === 'push' && has(rest, /^(-f|--force|--force-with-lease(=.*)?|--force-if-includes|--mirror|--delete|-d|--prune)$|^[+:]/) || sub === 'checkout' && pos.length > 1 && !has(rest, /^(-b|-t|--track|--orphan)$/)) return ask(`That git ${sub} can throw away work or rewrite history.`);
  // git config can set core.fsmonitor, core.pager or an alias that runs a program on the next git command.
  if (sub === 'config' && !/^(get|list)$/.test(pos[0]?.v ?? '') && (pos.length > 1 || /^(set|unset|edit|rename-section|remove-section)$/.test(pos[0]?.v ?? '') || has(rest, /^(--add|--unset(-all)?|--replace-all|--rename-section|--remove-section|-e|--edit)$/))) return ask('That git config command changes settings, which can make git run other programs.');
  if (sub === 'bisect' && pos[0]?.v === 'run' || sub === 'submodule' && pos.some((p) => p.v === 'foreach')) return ask(`That git ${sub} runs a command.`);
  if (!P.GIT_LOOK.has(sub)) return review(`git ${sub} changes the repository or shows file contents through other programs.`);
  if (has(rest, P.GIT_CHANGE_ARGS)) return ask(`That git ${sub} command changes the repository.`);
  if ((sub === 'branch' || sub === 'tag') && pos.length && !has(rest, /^(-l|--list|-a|--all|-r|--remotes|--contains|--merged|--no-merged|--points-at)$/)) return review(`That makes a new ${sub}.`);
  if (sub === 'remote' && pos.length) return ask('That git remote command changes or contacts remotes.');
  return safe();
}
