// Code written on the command line (python -c, node -e, perl -e, awk '...', osascript -e) and sed scripts. Running such
// code is the middle tier like any script, but code that plainly deletes, writes files or starts other programs asks:
// it would step around every rule the shell line itself gets. This catches the plain cases, not code bent on hiding.
import type { Word } from './lexer.ts';

/** The option whose value is code, per interpreter (python -c, node -e/-p, perl -e/-E, php -r ...). */
const FLAG: Record<string, RegExp> = {
  python: /^-[a-zA-Z]*c$/, node: /^(-[a-zA-Z]*[ep]|--eval|--print)$/, bun: /^(-e|--eval|-p|--print)$/, perl: /^-[a-zA-Z]*[eE]$/,
  ruby: /^-[a-zA-Z]*e$/, lua: /^-e$/, php: /^-r$/, osascript: /^-e$/, rscript: /^-e$/, gawk: /^(-e|--source)$/,
};
const DELETES = /\b(rmtree|remove(Sync)?|removedirs|unlink(Sync)?|rmdir(Sync)?|rm(Sync|_rf?|_f)?|truncate|rename(Sync)?|chmod(Sync)?|chown)\s*\(|\b(rm_rf|rm_r|File\.delete|FileUtils)\b/;
const WRITES = /\b(write_text|write_bytes|writeFile(Sync)?|appendFile(Sync)?|createWriteStream|copyFile(Sync)?|file_put_contents|writeTextFile|Bun\.write|shutil\.\w+|File\.write|IO\.write|symlink(Sync)?)\b|\bopen\s*\([^)]*,\s*['"][^'"]*[wax+]|\bopen\s*\([^)]*['"]\s*\+?[>|]/;
const RUNS = /\b(subprocess|child_process|shell_exec|passthru|proc_open|Open3|Deno\.(run|Command)|__import__|importlib|ctypes|b64decode|fromCharCode)\b|\b(os\.(system|popen\w*|exec\w*|spawn\w*|fork\w*)|os\.execute|pty\.spawn|Kernel\.(system|exec|spawn)|[Ii][Oo]\.popen)\b|\bBun\.(spawn|\$)|(?<![\w.$])(system|popen\w*|spawn\w*|exec(v|l|lp|vp|le|ve|vpe|lpe|Sync|File|FileSync)?|eval|Function|getattr|atob)\s*[('"`]|(?<![\w.$])(system|exec)\s+\S|\bqx\b|%x\{|\bdo (shell )?script\b|\brun script\b/;
const OSA = /\b(delete|keystroke|key code|System Events|empty|duplicate|Terminal|iTerm|doShellScript|ObjC|do JavaScript|javascript|send|open for access)\b|\$\.NS/i;
/** Code that asks the system's password store (or Kestrel's own saved keys) for a secret. */
const CREDS = /\b(keyring|keytar|secretstorage|SecItemCopyMatching|SecKeychain\w*|CryptUnprotectData|ProtectedData|find-(generic|internet)-password|ConvertTo-SecureString|SecureStringToBSTR|PtrToStringBSTR)\b/i;

/** The inline code a command line hands an interpreter, if any. */
function codeOf(name: string, args: Word[]): string[] {
  const kind = /^python[\d.]*$/.test(name) ? 'python' : name, re = FLAG[kind], out: string[] = [];
  if (kind === 'awk' || kind === 'gawk') { // the program is the first word that isn't an option, unless -f names a file
    for (let i = 0; i < args.length; i++) {
      const v = args[i]!.v;
      if (/^(-f|--file)$/.test(v)) return out;
      if (/^(-[Fv]|--field-separator|--assign)$/.test(v)) { i++; continue; }
      if (re?.test(v)) { if (args[i + 1]) out.push(args[++i]!.v); continue; }
      if (!/^-./.test(v)) return [...out, v];
    }
    return out;
  }
  if (kind === 'deno') return args[0]?.v === 'eval' ? args.slice(1).map((a) => a.v) : [];
  if (!re) return out;
  args.forEach((a, i) => { const m = /^--(eval|print)=(.*)$/s.exec(a.v); if (m) out.push(m[2]!); else if (re.test(a.v) && args[i + 1]) out.push(args[i + 1]!.v); });
  return out;
}

/** Why inline code asks, or null when it only computes, reads or prints. */
export function inlineRisk(name: string, args: Word[]): string | null {
  const code = codeOf(name, args), js = /^(node|bun|deno)$/.test(name);
  for (const c of code) {
    if (CREDS.test(c)) return `That ${name} code reads saved passwords or keys.`;
    if (DELETES.test(c)) return `That ${name} code deletes, moves or changes files.`;
    if (WRITES.test(c)) return `That ${name} code writes files.`;
    if (/^g?awk$/.test(name) && /\|\s*getline|\|&|\bprint[f]?\b[^;{}]*[>|]/.test(c)) return `That ${name} code writes files or runs other programs.`;
    if (RUNS.test(c) || (!js && c.includes('`'))) return `That ${name} code runs other programs or code it builds.`;
    if (name === 'osascript' && OSA.test(c)) return 'That AppleScript deletes, types, sends, runs shell or browser code, or controls other apps.';
  }
  return null;
}

/** sed's e command runs a program, and r, R, w and W read or write any file the script names (unless --sandbox). */
export function sedRisk(args: Word[]): boolean {
  if (args.some((a) => a.v === '--sandbox')) return false;
  if (args.some((a) => /^(-[a-zA-Z]*f|--file(=.*)?)$/.test(a.v))) return true;
  const scripts: string[] = [];
  args.forEach((a, i) => { const m = /^--expression=(.*)$/s.exec(a.v); if (m) scripts.push(m[1]!); else if (/^(-[a-zA-Z]*e|--expression)$/.test(a.v) && args[i + 1]) scripts.push(args[i + 1]!.v); });
  if (!scripts.length) { const first = args.find((a) => !/^-./.test(a.v)); if (first) scripts.push(first.v); }
  return scripts.some((s) => /(^|[;{}\n\d$/!,\s])[gpiImM\d]*[ewWrR](\s|$|;|\})/.test(s));
}
