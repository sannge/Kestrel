// What each program is known to do. Anything not listed here is unknown, and unknown always asks.

/** Never, whoever asks: admin rights, disks, boot, keychains, scheduled or background jobs, system protection. */
export const NEVER = new Set([
  'sudo', 'su', 'doas', 'pkexec', 'runas', 'reboot', 'shutdown', 'halt', 'poweroff', 'init', 'fdisk', 'sfdisk', 'parted', 'gparted',
  'diskpart', 'format', 'bcdedit', 'vssadmin', 'wbadmin', 'cipher', 'launchctl', 'crontab', 'at', 'batch', 'atq', 'tccutil', 'csrutil',
  'nvram', 'spctl', 'systemd-run', 'secret-tool', 'kwallet-query', 'gdbus', 'busctl', 'dbus-send', 'security', 'keychain',
  'cmdkey', 'vaultcmd', 'mimikatz', 'chattr', 'visudo', 'passwd', 'chpasswd', 'useradd', 'userdel', 'usermod', 'dscl', 'sysadminctl',
  'kextload', 'kextunload', 'insmod', 'rmmod', 'modprobe', 'iptables', 'pfctl', 'networksetup', 'scutil', 'bless', 'dism', 'sfc',
]);
/** Shells and interpreters: piping anything into them runs code nobody has seen. */
export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'tcsh', 'csh', 'ash']);
export const WIN_SHELLS = new Set(['powershell', 'pwsh', 'cmd']);
export const INTERPRETERS = new Set(['python', 'python3', 'python2', 'node', 'deno', 'bun', 'perl', 'ruby', 'php', 'lua', 'osascript', 'tclsh', 'wscript', 'cscript', 'mshta', 'rscript', 'awk', 'gawk']);
/** Programs that pass the rest of the line to another program; the classifier looks through them. */
export const WRAPPERS = new Set(['env', 'nohup', 'nice', 'time', 'timeout', 'command', 'builtin', 'exec', 'caffeinate', 'stdbuf', 'ionice', 'xargs', 'watch', 'start', 'busybox']);
/** Wrapper options whose value is the next word, not the program. */
export const WRAPPER_VALUES: Record<string, Set<string>> = {
  env: new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string']), timeout: new Set(['-s', '--signal', '-k', '--kill-after']),
  stdbuf: new Set(['-i', '-o', '-e', '--input', '--output', '--error']), nice: new Set(['-n', '--adjustment']), ionice: new Set(['-c', '-n', '--class', '--classdata']),
};
/** Build tools: they run the project's own code, which is the middle tier like `npm test`. */
export const BUILDERS = new Set(['make', 'cmake', 'ninja', 'meson', 'gradle', 'mvn', 'cargo', 'go', 'tsc', 'dotnet', 'swift', 'rustc', 'javac', 'java', 'gcc', 'g++', 'clang', 'cc']);
/** Options naming the folder a copy or unpack writes into. */
export const DIR_FLAGS: Record<string, RegExp> = {
  cp: /^(-t|--target-directory)$/, mv: /^(-t|--target-directory)$/, ln: /^(-t|--target-directory)$/, install: /^(-t|--target-directory)$/,
  tar: /^(-C|--directory)$/, unzip: /^-d$/,
};
/** Only look, never change: safe unless a rule below turns a flag or argument into a change. */
export const LOOK = new Set([
  'ls', 'pwd', 'date', 'cal', 'cat', 'head', 'tail', 'wc', 'echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'find', 'fd', 'du', 'df',
  'ps', 'uname', 'sw_vers', 'whoami', 'id', 'hostname', 'uptime', 'which', 'whereis', 'type', 'file', 'stat', 'mdfind', 'mdls', 'tree',
  'sort', 'uniq', 'xxd', 'od', 'hexdump', 'cut', 'tr', 'nl', 'column', 'diff', 'cmp', 'basename', 'dirname', 'realpath', 'readlink',
  'printenv', 'true', 'false', 'test', '[', 'jq', 'man', 'defaults', 'sysctl', 'sed', 'md5', 'md5sum', 'shasum', 'sha256sum', 'cksum',
  'lsof', 'vm_stat', 'sleep', 'free', 'lscpu', 'nproc', 'arch', 'locale', 'tput', 'seq', 'rev', 'fold', 'expand', 'comm', 'join',
  'paste', 'strings', 'otool', 'nm', 'pgrep', 'pstree', 'less', 'more', '[[', 'unset', 'dir', 'where', 'findstr',
]);
/** Shell builtins that set the shell's own options or variables; each NAME=value still gets the hijack check. */
export const SETTERS = new Set(['export', 'set', 'declare', 'typeset', 'readonly', 'local']);
/** Variables that swap which program or library runs, or make one run a command: setting one always asks. */
export const HIJACK = /^(PATH|HOME|ZDOTDIR|IFS|CDPATH|LD_\w*|DYLD_\w*|NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONSTARTUP|PYTHONHOME|PERL5\w*|RUBYOPT|RUBYLIB|BASH_ENV|ENV|GIT_\w*|SHELL|PROMPT_COMMAND|PS[0-4]|PAGER|MANPAGER|MANOPT|SYSTEMD_PAGER|LESS|LESSOPEN|LESSCLOSE|LESSKEY\w*|EDITOR|VISUAL|BROWSER|\w*_ASKPASS|XDG_\w*|CURL_HOME|WGETRC|GCONV_PATH|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|npm_config_\w*|COMSPEC|PATHEXT|PSModulePath)=/i;
/** Programs that read the files they're given, so a secret named on the line is a secret read. */
export const READS_ARGS_NOT = new Set(['echo', 'printf', 'which', 'whereis', 'type', 'man', 'seq', 'yes', 'sleep', 'test', '[', '[[', 'pgrep', 'mdfind', 'cd', 'unset', 'eval']);
/** Always walks a whole tree. */
export const ALWAYS_RECURSIVE = new Set(['find', 'fd', 'du', 'tree', 'rg', 'ag', 'mdfind', 'tar', '7z', 'ditto', 'rsync']);
export const DELETERS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'srm', 'trash', 'del', 'erase', 'rd', 'remove-item', 'ri']);
export const NETWORK = new Set(['curl', 'wget', 'nc', 'ncat', 'netcat', 'ssh', 'scp', 'sftp', 'rsync', 'ftp', 'telnet', 'socat', 'invoke-webrequest', 'iwr', 'irm', 'invoke-restmethod', 'bitsadmin', 'certutil']);
/** macOS and Windows processes whose loss takes the desktop or the session down with them. */
export const CRITICAL_PROCS = new Set(['finder', 'dock', 'systemuiserver', 'loginwindow', 'windowserver', 'launchd', 'kernel_task', 'explorer', 'explorer.exe', 'csrss', 'winlogon', 'lsass', 'svchost', 'systemd', 'init', 'gnome-shell', 'plasmashell', 'xorg']);
/** Programs whose `--version` style question changes nothing. */
export const VERSIONED = new Set(['node', 'npm', 'npx', 'python', 'python3', 'git', 'brew', 'deno', 'bun', 'go', 'cargo', 'rustc', 'java', 'ruby', 'perl', 'pnpm', 'yarn', 'pip', 'pip3', 'codex', 'claude', 'gemini']);
/** Git subcommands that only look; every other one asks. */
export const GIT_LOOK = new Set(['status', 'log', 'branch', 'tag', 'remote', 'rev-parse', 'ls-files', 'describe', 'shortlog', 'version']);
/** Flags that make a looking program change something or run something else. */
export const CHANGING_FLAGS: Record<string, RegExp> = {
  find: /^-(delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/,
  fd: /^(-x|-X|--exec|--exec-batch)$/,
  sort: /^(-o|--output(=.*)?|--compress-program(=.*)?)$/,
  tree: /^-o$/,
  xxd: /^-r$/,
  man: /^(-P|--pager(=.*)?|-H|--html(=.*)?)$/,
  rg: /^(--pre(=.*)?|-z|--search-zip)$/,
  sysctl: /^-w$/,
  git: /^(--output(=.*)?|-p|--patch|--ext-diff|-c|--exec-path(=.*)?|--exec(=.*)?|-x|--extcmd(=.*)?|--upload-pack(=.*)?|--receive-pack(=.*)?|--open-files-in-pager(=.*)?|-O.*|--config(=.*)?|--template(=.*)?)$/,
  sed: /^(-i.*|--in-place(=.*)?|-e|--expression(=.*)?|-f|--file(=.*)?)$/,
  date: /^(-s|--set(=.*)?)$/,
  less: /^(-o.*|-O.*|--log-file(=.*)?|--LOG-FILE(=.*)?|\+.*)$/,
};
/** Git list commands become changes with these flags (branch -D, tag -d, remote add ...). */
export const GIT_CHANGE_ARGS = /^(-d|-D|-m|-M|-c|-C|-f|--delete|--move|--copy|--force|--set-upstream-to(=.*)?|-u|--unset-upstream|add|remove|rm|rename|set-url|set-head|prune|--add|--unset|--replace-all|--edit|-e|--global|--system|--file)$/;
/** Package managers and tools whose listing subcommands only look. */
export const SUB_LOOK: Record<string, Set<string>> = {
  npm: new Set(['ls', 'list', 'view', 'outdated', 'help', 'root', 'prefix']), pnpm: new Set(['ls', 'list', 'outdated']),
  yarn: new Set(['list', 'info', 'why']), brew: new Set(['list', 'ls', 'info', 'search', 'outdated', 'deps', 'doctor']),
  pip: new Set(['list', 'show', 'freeze']), pip3: new Set(['list', 'show', 'freeze']), defaults: new Set(['read', 'domains', 'read-type']),
};
/** Network programs that only download, and the flags that make them send data instead. */
export const FETCHERS = new Set(['curl', 'wget', 'invoke-webrequest', 'iwr', 'irm', 'invoke-restmethod']);
/** Short options match with their value joined on (`-d@file`); PowerShell's are matched in any case. */
export const UPLOAD = /^(-[dFTXubH].*|--(data(-\w+)?|form(-string)?|json|upload-file|request|post-(data|file)|user|cookie|header)(=.*)?|@.*)$/;
export const PS_UPLOAD = /^-(body|infile|method)$/i;
/** Package managers: installing or removing software always asks. */
export const INSTALLERS = new Set(['apt', 'apt-get', 'dnf', 'yum', 'pacman', 'zypper', 'snap', 'flatpak', 'winget', 'choco', 'scoop', 'port', 'gem', 'cargo', 'go', 'uv', 'conda', 'mas', 'softwareupdate', 'bun', 'deno', 'pipx']);
export const INSTALL = /^(install|i|in|add|uninstall|remove|rm|un|upgrade|update|up|ci|link|unlink|publish|tap|untap|reinstall|global|dlx|get)$/i;
/** Programs that download a package and run it straight away. */
export const RUNS_PACKAGES = new Set(['npx', 'pnpx', 'bunx', 'uvx']);
/** Git subcommands that can throw away work or rewrite history. */
export const GIT_DESTROY = /^(clean|restore|filter-branch|filter-repo|gc|prune|reflog|update-ref|replace|rm)$/;
/** ...and the ones that do only with these arguments. */
export const GIT_DESTROY_IF: Record<string, RegExp> = { reset: /^--(hard|merge|keep)$/, checkout: /^(-f|--force|--discard-changes|--|\.|-B)$/, switch: /^(-f|--force|--discard-changes|-C)$/, stash: /^(drop|clear)$/, branch: /^(-D|--delete)$/ };
