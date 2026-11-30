// Where files may be read or written. Paths are compared as lower-case, forward-slash strings on every platform:
// macOS and Windows disks ignore case, so "~/.SSH/id_rsa" is the same file as "~/.ssh/id_rsa".
import fs from 'node:fs';
import nodePath from 'node:path';
import { ask, block, review, safe, type Verdict } from './verdict.ts';

const posix = nodePath.posix;
export const slash = (p: unknown): string => String(p ?? '').replace(/\\/g, '/');
const isAbs = (p: string): boolean => p.startsWith('/') || /^[a-z]:\//i.test(p);
const fold = (p: string): string => p.toLowerCase();
// Windows ignores trailing dots and spaces in names (".ssh." is ".ssh"): strip them so they can't dodge a rule.
const trimWin = (p: string): string => p.replace(/[. ]+(?=\/|$)/g, (m, i: number) => (i === 0 || p[i - 1] === '/' ? m : ''));

/** Secrets: keys, tokens, passwords, cookies, keychains, shell history and AI-subscription logins. Never read. */
const SECRET = [
  /(^|\/)\.(ssh|gnupg|aws|azure|pki|password-store|tauri|gg|oci)(\/|$)/, /(^|\/)\.kube\/config$/, /(^|\/)\.docker\/config\.json$/,
  /(^|\/)\.(netrc|npmrc|pypirc|git-credentials|pgpass|my\.cnf)$/, /(^|\/)\.config\/(gh|gcloud|op|anthropic|hub|rclone|github-copilot)(\/|$)/,
  /(^|\/)\.claude\/\.credentials\.json$/, /(^|\/)\.claude\.json$/, /(^|\/)\.codex\/auth\.json$/, /(^|\/)kestrel\/secrets\.[\w.-]+$/,
  /(^|\/)jarvis\/data\/secrets\.json$/, /(^|\/)library\/(keychains|cookies)(\/|$)/, /\/(cookies|login data( for account)?|web data|local state)(-journal)?$/,
  // Editors' and agents' tool-server settings: they hold API keys, and name programs that start with the editor.
  /(^|\/)(\.cursor\/mcp\.json|\.codeium\/windsurf\/mcp_config\.json|code\/user\/mcp\.json|\.gemini\/settings\.json)$/,
  /(^|\/)\.env(?!\.(example|sample|template)$)(\.[\w-]+)?$/, /\.(pem|p12|pfx|key|keystore|jks|kdbx|ovpn|ppk)$/, /(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?([.~][\w~]*)?$/,
  /(^|\/)\.(bash|zsh|fish|python|node_repl|psql|mysql|sh|sqlite|rediscli|irb)_history$/, /(^|\/)(\.zhistory|\.histfile|\.local\/share\/zsh\/history|\.config\/fish\/fish_history)$/, /(^|\/)\.zsh_sessions(\/|$)/, /(^|\/)consolehost_history\.txt$/,
  /(^|\/)appdata\/(roaming\/microsoft\/(credentials|protect|crypto|systemcertificates)|local\/microsoft\/credentials)(\/|$)/,
  /\/(user data|profiles)\/.*\/(cookies(\.sqlite)?|login data|logins\.json|key4\.db)$/, /(^|\/)\.local\/share\/(keyrings|kwalletd)(\/|$)/,
  /(^|\/)\.(mozilla|thunderbird)\/.*\/(cookies\.sqlite|logins\.json|key4\.db|cert9\.db)$/,
  /(^|\/)(\.cargo\/credentials(\.toml)?|\.gem\/credentials|\.terraform\.d\/credentials\.tfrc\.json|\.vault-token|\.s3cfg|\.gemini\/oauth_creds\.json|(\.cache\/|\.)huggingface\/token|\.local\/share\/fish\/fish_history)$/,
  // Tool and cloud logins, wallets, and chat apps' saved sessions.
  /(^|\/)(\.config\/git\/credentials|\.m2\/settings(-security)?\.xml|\.gradle\/gradle\.properties|(\.composer|\.config\/composer)\/auth\.json|\.boto|\.databrickscfg|\.dbt\/profiles\.yml|wallet\.dat|\.nuget\/nuget\/nuget\.config|\.aider\.conf\.yml|\.bundle\/config|library\/application support\/claude\/claude_desktop_config\.json)$/,
  /(^|\/)(\.kube|\.vercel|\.netlify|\.supabase|\.pulumi|\.minikube|\.tsh|\.age|\.ethereum|\.electrum|\.subversion\/auth|\.(wrangler|fly|railway|ngrok2|openai|snowsql|aliyun|ibmcloud|continue)|\.config\/(netlify|ngrok|sops|age|heroku|doctl|glab-cli|stripe|openai|filezilla|configstore|goose)|library\/application support\/(bitcoin|exodus|com\.vercel\.cli|ngrok))(\/|$)/,
  /\/(discord|slack)\/local storage(\/|$)/,
  // A process's environment, command line and memory hold Kestrel's own keys (and other programs'): /proc/self/environ, /proc/123/mem ...
  /^\/proc\/[^/]+\/(task\/[^/]+\/)?(environ|cmdline|mem|maps|fd)(\/|$)/, /^\/proc\/(self|thread-self)(\/|$)/,
];
/** Other apps' private data: reading it sets off macOS privacy prompts or reaches mail and messages. */
const PRIVATE = [
  /(^|\/)library\/(containers|group containers|application support\/com\.apple\.tcc|mail|messages|safari|calendars|photos|accounts|metadata\/coreduet)(\/|$)/,
  /(^|\/)pictures\/photos library\.photoslibrary(\/|$)/, /(^|\/)music\/(music|itunes)(\/|$)/, /(^|\/)appdata\/local\/packages(\/|$)/,
];
/** Writing here could make something run later on its own, or change how the system or this app behaves. */
const NO_WRITE = [
  /(^|\/)\.(zshrc(\.zwc)?|zprofile|zshenv|zlogin|zlogout|zcompdump[\w.-]*|kshrc|mkshrc|cshrc|tcshrc|bashrc|bash_profile|bash_login|bash_logout|profile|login|inputrc|xprofile|xinitrc|xsession|xsessionrc|pam_environment|gitconfig|curlrc|wgetrc|bash_aliases|bash_completion|wezterm\.lua)$/,
  // bash sources completion files at every start; terminals' settings name the shell (or the code) they start.
  /(^|\/)(\.bash_completion\.d|\.local\/share\/bash-completion|\.config\/(kitty|alacritty|wezterm|ghostty))(\/|$)/,
  // Startup files of editors, multiplexers and REPLs that can run shell commands when they start.
  /(^|\/)\.(vimrc|gvimrc|exrc|emacs|tmux\.conf|screenrc|psqlrc|sqliterc|irbrc|pryrc|rprofile|hgrc|condarc|lesskey)$/, /(^|\/)\.(emacs\.d|vim|oh-my-zsh|pip)(\/|$)/, /(^|\/)\.config\/(nvim|tmux|pip|zsh|lesskey)(\/|$)/, /(^|\/)\.git\/(config|hooks)(\/|$)/,
  /(^|\/)\.config\/(fish|autostart|autostart-scripts|systemd|environment\.d|git|plasma-workspace\/(env|shutdown))(\/|$)/,
  /(^|\/)\.local\/share\/(systemd|dbus-1|applications|kservices[56]?)(\/|$)/, /\.(desktop|app|plist|lnk|url|scr)(\/|$)/,
  /(^|\/)library\/(launchagents|launchdaemons|startupitems|preferences|keychains|application support\/(com\.apple[^/]*|iterm2\/scripts\/autolaunch))(\/|$)/,
  // Folders whose files run on their own: rc.d folders, IPython startup, editor extensions, window-manager autostart, tool settings that name a program.
  /(^|\/)(\.(bashrc|zshrc)\.d|\.ipython\/profile_[^/]+\/startup|\.hammerspoon|\.(vscode|vscode-insiders|vscode-oss|cursor|windsurf)\/extensions|\.config\/(powershell|direnv|i3|sway|hypr|openbox|lxsession|labwc|awesome|bspwm|qtile))(\/|$)/, /(^|\/)\.(yarnrc(\.yml)?|bunfig\.toml|cargo\/config(\.toml)?)$/,
  /(^|\/)\.(ssh|gg|tauri|claude|codex)(\/|$)/, /(^|\/)jarvis\/(skills|data)(\/|$)/, /(^|\/)(library\/application support|appdata\/roaming|\.local\/share|\.config)\/kestrel(\/|$)/, /(^|\/)appdata\/local\/programs(\/|$)/, /(^|\/)crontab$/, /\/site-packages\/([^/]*\.pth|(site|user)customize\.py)$/, /\/start menu\/programs\/startup(\/|$)/,
  /(^|\/)documents\/(windows)?powershell\/.*profile\.ps1$/, /^[a-z]:\/(windows|program files( \(x86\))?|programdata)(\/|$)/,
];
/** Folders on PATH under home: a new file there can stand in for a real program (git, python, ls) in every later command. */
const ON_PATH = /^(\.local\/bin|bin|go\/bin|\.cargo\/bin|\.npm-global\/bin|\.bun\/bin|\.deno\/bin|\.volta\/bin|\.yarn\/bin|\.pyenv\/shims|\.rbenv\/shims|\.asdf\/shims|\.dotnet\/tools|scoop\/shims|appdata\/local\/microsoft\/windowsapps|appdata\/roaming\/npm)\/[^/]+$/;
/** Where the secrets and private data above live under home: reading all of a folder above one of these reaches it. */
const SECRET_ROOTS = [
  '.ssh', '.gnupg', '.aws', '.azure', '.pki', '.password-store', '.tauri', '.gg', '.kube/config', '.docker/config.json', '.netrc', '.npmrc',
  '.pypirc', '.git-credentials', '.pgpass', '.my.cnf', '.config/gh', '.config/gcloud', '.config/op', '.config/anthropic', '.config/hub',
  '.config/kestrel', '.config/google-chrome', '.config/chromium', '.claude/.credentials.json', '.claude.json', '.codex/auth.json', '.env',
  '.bash_history', '.zsh_history', '.zsh_sessions', '.local/share/keyrings', '.local/share/kwalletd', '.local/share/kestrel', '.mozilla',
  'library/keychains', 'library/cookies', 'library/containers', 'library/group containers', 'library/mail', 'library/messages', 'library/safari',
  'library/calendars', 'library/photos', 'library/accounts', 'library/application support/com.apple.tcc', 'library/application support/kestrel',
  'library/application support/google/chrome', 'library/application support/firefox', 'pictures/photos library.photoslibrary', 'music/music',
  'appdata/roaming/microsoft', 'appdata/local/microsoft/credentials', 'appdata/local/packages', 'appdata/local/google/chrome', 'appdata/roaming/kestrel',
  'appdata/roaming/mozilla', 'jarvis/data', '.oci', '.config/rclone', '.config/github-copilot', '.cargo/credentials', '.cargo/credentials.toml', '.gem/credentials',
  '.terraform.d/credentials.tfrc.json', '.vault-token', '.s3cfg', '.gemini/oauth_creds.json', '.cache/huggingface/token', '.local/share/fish/fish_history', '.thunderbird',
  'library/application support/microsoft edge', 'library/application support/bravesoftware', 'library/application support/arc', 'library/application support/vivaldi', 'library/application support/chromium',
  'library/application support/com.operasoftware.opera', 'library/thunderbird', 'library/application support/1password', 'library/application support/slack', 'library/application support/discord',
  '.config/microsoft-edge', '.config/bravesoftware', '.config/vivaldi', '.config/opera', '.config/slack', '.config/discord', 'appdata/local/microsoft/edge', 'appdata/local/bravesoftware',
  'appdata/local/vivaldi', 'appdata/roaming/opera software', 'appdata/roaming/thunderbird', 'appdata/roaming/slack', 'appdata/roaming/discord', '.kube', '.ethereum', '.electrum',
];
/** Startup files and settings folders under home: copying a whole folder over one of their parents could replace them. */
const NO_WRITE_ROOTS = ['.zshrc', '.zshenv', '.zprofile', '.bashrc', '.bash_profile', '.profile', '.gitconfig', '.vimrc', '.ssh', '.claude', '.codex', '.config/autostart',
  '.config/systemd', '.config/git', '.config/fish', '.config/nvim', '.config/kestrel', '.local/share/applications', '.local/share/systemd', 'library/launchagents',
  'library/preferences', 'library/application support/kestrel', 'appdata/roaming/microsoft/windows/start menu', 'appdata/roaming/kestrel', 'documents/powershell', 'documents/windowspowershell'];
/** Whether the folder `abs` is home or holds one of those places. */
export function protectedBelow(abs: string, home: string): boolean {
  const mine = [abs, realOf(abs)].map(fold), homes = [slash(home), realOf(slash(home))].map(fold);
  return NO_WRITE_ROOTS.some((r) => homes.some((h) => mine.some((a) => `${h}/${r}`.startsWith(a + '/'))));
}
const SYSTEM = /^\/(system|usr|bin|sbin|etc|private\/(etc|var)|library|applications|var|opt|cores|boot|dev|proc|sys|lib|lib64|root|snap)(\/|$)/;

/** An absolute, normalized, forward-slash path: "~" and relative paths resolve against home (or cwd). */
export const resolvePath = (p: string, home: string, cwd = home): string => kept(`path:${home}\0${cwd}\0${p}`, () => resolveText(p, home, cwd));
function resolveText(p: string, home: string, cwd: string): string {
  const s = trimWin(slash(p).trim()).replace(/^\/\/[?.]\/(?=[a-z]:)/i, ''), h = slash(home), c = slash(cwd); // \\?\C:\x is C:\x
  // C:x is relative to the folder Windows keeps for drive C: the current folder if it's on C:, else (as a best guess) the drive's root.
  const drive = /^[a-z]:(?!\/)/i.test(s) && /^[a-z]:\//i.test(h) ? s.slice(0, 2) : '';
  const rel = drive ? (fold(c).startsWith(fold(drive)) ? posix.join(c, s.slice(2)) : posix.join(drive + '/', s.slice(2))) : null;
  const abs = rel ?? (s === '~' ? h : s.startsWith('~/') ? posix.join(h, s.slice(2)) : isAbs(s) ? s : posix.join(c, s));
  return (isUnc(s) ? '/' : '') + posix.normalize(abs).replace(/(.)\/$/, '$1');
}
/** \\host\share (or //host/share): another computer, reached over SMB, which leaks the name and a login hash. */
export const isUnc = (p: string): boolean => /^\/\/[^/]/.test(slash(p).trim()) && !/^\/\/[?.]\/[a-z]:/i.test(slash(p).trim());
const UNC = (p: string) => ask(`${p} is on another computer's network share.`);
const relTo = (abs: string, home: string): string => (abs === home ? '' : abs.startsWith(home + '/') ? abs.slice(home.length + 1) : abs);

/** Disk answers kept for one whole check (a command line looks at the same folders hundreds of times); null outside one. */
let memo: Map<string, unknown> | null = null;
export function remembering<T>(fn: () => T): T {
  if (memo) return fn();
  memo = new Map();
  try { return fn(); } finally { memo = null; }
}
const kept = <T>(key: string, get: () => T): T => {
  if (!memo) return get();
  const v = memo.get(key);
  if (v !== undefined || memo.has(key)) return v as T;
  const got = get();
  memo.set(key, got);
  return got;
};

/** Where a path really leads once symlinks are followed: the deepest part that exists is resolved, the rest kept. */
export const realOf = (abs: string, depth = 0): string => kept(`real:${depth}:${abs}`, () => realOfDisk(abs, depth));
function realOfDisk(abs: string, depth: number): string {
  if (depth > 8 || !isAbs(abs)) return abs;
  // From the root down to the deepest part that is there (once one part is missing, nothing below it can be): a long
  // made-up path costs a few looks, not one per level.
  const root = abs.startsWith('/') ? '/' : '', parts = abs.split('/').filter(Boolean), upTo = (k: number) => root + parts.slice(0, k).join('/');
  let st: fs.Stats | undefined, k = 0;
  for (let i = 1; i <= parts.length; i++) {
    const here = upTo(i), s = kept(`lstat:${here}`, (): fs.Stats | undefined => { try { return fs.lstatSync(here, { throwIfNoEntry: false }); } catch { return undefined; } });
    if (!s) break;
    st = s; k = i;
  }
  const at = upTo(k), rest = parts.slice(k);
  if (rest.length && depth === 0) memo?.set(`exists:${abs}`, false); // the walk already shows it isn't there
  if (!at) return abs;
  try {
    if (st?.isSymbolicLink()) {
      const t = slash(fs.readlinkSync(at));
      return realOf(posix.join(isAbs(t) ? t : posix.join(posix.dirname(at), t), ...rest), depth + 1);
    }
    return posix.join(slash(fs.realpathSync.native(at)), ...rest);
  } catch { return abs; }
}
/** The path as written and where it really leads (lower-cased), each also relative to home. */
function forms(abs: string, home: string): string[] {
  const h = fold(slash(home)), hr = fold(realOf(slash(home)));
  const all = new Set([abs, realOf(abs)].map(fold));
  return [...new Set([...all].flatMap((a) => [a, relTo(a, h), relTo(a, hr)]))];
}
const hits = (abs: string, home: string, rules: RegExp[], id = rules.map(String).join()): boolean => kept(`hits:${id}:${home}:${abs}`, () => forms(abs, home).some((f) => rules.some((re) => re.test(f))));

export const isSecretPath = (abs: string, home: string): boolean => hits(abs, home, SECRET, 'secret');
export const onPath = (abs: string, home: string): boolean => hits(abs, home, [ON_PATH], 'path');
export const isPrivatePath = (abs: string, home: string): boolean => hits(abs, home, PRIVATE, 'private');
/** True when the path (or where it leads) is home or inside it: home may itself sit under /var or /private on macOS. */
export function inHome(abs: string, home: string): boolean {
  const roots = [slash(home), realOf(slash(home))].map(fold);
  return [abs, realOf(abs)].map(fold).every((a) => roots.some((h) => a === h || a.startsWith(h + '/')));
}
export const isNoWritePath = (abs: string, home: string): boolean =>
  hits(abs, home, [...SECRET, ...NO_WRITE], 'nowrite') || (!inHome(abs, home) && [abs, realOf(abs)].map(fold).some((f) => SYSTEM.test(f)));

/** Folders that are home itself, a whole disk, or the folder all users live in: too broad to search or remove. */
export function isBroad(abs: string, home: string): boolean {
  const a = fold(abs), h = fold(slash(home));
  return a === h || a === '/' || /^[a-z]:$/.test(a) || /^[a-z]:\/$/.test(a) || /^\/(users|home|volumes)$/.test(a) || /^[a-z]:\/users$/.test(a)
    || a === `${h}/library` || a === `${h}/appdata`;
}

/** Whether `abs` is in (or is) one of the read-only folders, following links, in any letter case. */
export function inReadOnly(abs: string, home: string, readOnly: string[] = []): boolean {
  if (!readOnly.length) return false;
  const mine = [abs, realOf(abs)].map(fold);
  return readOnly.some((d) => {
    const o = resolvePath(d, home);
    return [o, realOf(o)].map(fold).some((r) => mine.some((a) => a === r || a.startsWith(r + '/')));
  });
}
export const READ_ONLY_REASON = 'That folder is read-only evidence, so nothing in it may change.';

/** The first secret or private place inside the folder `abs`, following links, if there is one. */
function secretBelow(abs: string, home: string): string | null {
  const mine = [abs, realOf(abs)].map(fold), homes = [...new Set([slash(home), realOf(slash(home))].map(fold))];
  // Every folder that holds one of them (home, its parents, ~/.config ...), so most paths are answered by one lookup.
  const above = kept(`above:${homes.join('|')}`, () => new Set(SECRET_ROOTS.flatMap((r) => homes.flatMap((h) => `${h}/${r}`.split('/').map((_, i, all) => all.slice(0, i + 1).join('/') || '/')))));
  if (!mine.some((a) => above.has(a))) return null;
  for (const r of SECRET_ROOTS) for (const h of homes) if (mine.some((a) => `${h}/${r}/`.startsWith(a + '/'))) return `~/${r}`;
  return null;
}
export interface ReadOpts { recursive?: boolean; cwd?: string }
export const checkRead = (p: string, home: string, { recursive = false, cwd }: ReadOpts = {}): Verdict & { path: string } => kept(`read:${recursive}:${home}:${cwd}:${p}`, () => readCheck(p, home, recursive, cwd));
function readCheck(p: string, home: string, recursive: boolean, cwd?: string): Verdict & { path: string } {
  const abs = resolvePath(p, home, cwd);
  if (isUnc(abs)) return { ...UNC(p), path: abs };
  if (isSecretPath(abs, home)) return { ...block(`${p} holds passwords or keys, so I never read it.`), path: abs };
  if (isPrivatePath(abs, home)) return { ...block(`${p} is another app's private data.`), path: abs };
  if (recursive && isBroad(abs, home)) return { ...block(`Searching all of ${p || '/'} reaches into every app's data. Pick a specific folder.`), path: abs };
  const inside = recursive ? secretBelow(abs, home) : null;
  if (inside) return { ...block(`${p} holds ${inside}, which keeps passwords, keys or another app's data, so I never read all of it.`), path: abs };
  return { ...safe(), path: abs };
}

/**
 * A key or password file somewhere under the folder `abs` (a project's .env, a .pem, an id_rsa), found by a walk that
 * spends `budget` (entries looked at, shared by the whole command). null: none; undefined: too many files to tell.
 * Package and git folders are skipped (their files aren't the user's keys); links are checked as where they lead.
 */
export function keyFileBelow(abs: string, home: string, budget: { left: number }, hidden = true): string | null | undefined {
  if (!isDir(abs)) return null;
  const todo: [string, number][] = [[abs, 0]];
  for (let next = todo.pop(); next; next = todo.pop()) {
    const [dir, depth] = next;
    let ents: fs.Dirent[] = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (--budget.left < 0) return undefined;
      if (!hidden && e.name.startsWith('.')) continue;
      const p = posix.join(slash(dir), e.name), f = fold(trimWin(p));
      if (SECRET.some((re) => re.test(f)) || PRIVATE.some((re) => re.test(f))) return p;
      if (e.isSymbolicLink()) { if ((budget.left -= 50) < 0) return undefined; if (checkRead(p, home, { recursive: true }).level !== 'safe') return p; continue; }
      if (e.isDirectory() && !/^(node_modules|\.git)$/i.test(e.name)) { if (depth >= 16) return undefined; todo.push([p, depth + 1]); }
    }
  }
  return null;
}

export interface WriteOpts { exists?: boolean; own?: string | null; readOnly?: string[]; cwd?: string; notes?: string }
/** Whether a path is there, and whether it is a folder, once per check. */
export const onDisk = (p: string): boolean => kept(`exists:${p}`, () => fs.existsSync(p));
export const isDir = (p: string): boolean => memo?.get(`exists:${p}`) !== false && kept(`dir:${p}`, () => { try { return !!fs.statSync(p, { throwIfNoEntry: false })?.isDirectory(); } catch { return false; } });
/** The git working tree a path is in, if any: git can bring back what changes there. */
export const repoRoot = (dir: string): string | null => kept(`git:${dir}`, () => repoRootDisk(dir));
function repoRootDisk(dir: string): string | null {
  // Stops at the root, or at a Windows drive letter: posix dirname turns 'C:' into '.', which would be the current folder.
  for (let d = slash(dir); d.includes('/'); d = nodePath.posix.dirname(d)) {
    try { if (fs.existsSync(nodePath.join(d, '.git'))) return d; } catch { /* keep walking */ }
    if (nodePath.posix.dirname(d) === d) break;
  }
  return null;
}

/** New files inside home (or the temp folder) are fine; overwriting asks, or is the middle tier in a project; protected places never. */
export const checkWrite = (p: string, home: string, o: WriteOpts = {}): Verdict & { path: string } => kept(`write:${home}:${JSON.stringify([p, o])}`, () => writeCheck(p, home, o));
function writeCheck(p: string, home: string, { exists = false, own = null, readOnly = [], cwd, notes }: WriteOpts): Verdict & { path: string } {
  const abs = resolvePath(p, home, cwd);
  if (isUnc(abs)) return { ...UNC(p), path: abs };
  if (inReadOnly(abs, home, readOnly)) return { ...block(READ_ONLY_REASON), path: abs };
  if (isNoWritePath(abs, home)) return { ...block(`${p} is protected (keys, settings, startup files or an app), so I won't write to it.`), path: abs };
  const tmp = (a: string) => /^\/(private\/)?tmp\//.test(a);
  if (!(inHome(abs, home) && fold(abs) !== fold(slash(home))) && ![abs, realOf(abs)].map(fold).every(tmp)) return { ...block(`I only write inside your home folder, not ${p}.`), path: abs };
  if (onPath(abs, home)) return { ...ask(`${p} is in a folder on your PATH, where a new file can stand in for a real program.`), path: abs };
  if (exists && own) {
    const o = resolvePath(own, home), mine = [o, realOf(o)].map(fold);
    if ([abs, realOf(abs)].map(fold).every((a) => mine.some((d) => a === d || a.startsWith(d + '/')))) return { ...safe(), path: abs };
  }
  // Overwriting in the notes or a project folder is the middle tier (backed up first, and git can undo a project); anywhere else it asks.
  const name = relTo(abs, slash(home)) || abs, ns = notes ? [resolvePath(notes, home)].flatMap((d) => [d, realOf(d)]).map((d) => fold(slash(d))) : [];
  // AGENTS.md and Skills/ go into every later chat's instructions, so even a new one asks (save_skill is the reviewed way in).
  if ([abs, realOf(abs)].map(fold).some((a) => ns.some((d) => a === `${d}/agents.md` || a.startsWith(`${d}/skills/`)))) return { ...ask(`Change ${name}? Your standing notes and skills go into every chat.`), path: abs };
  return { ...(!exists ? safe() : [abs, realOf(abs)].map(fold).some((a) => ns.some((d) => a.startsWith(d + '/'))) || repoRoot(nodePath.posix.dirname(abs)) ? review(`Overwrite ${name} (backed up first)?`) : ask(`Overwrite ${name}?`)), path: abs };
}
