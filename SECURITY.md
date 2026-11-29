# Security

Kestrel runs AI models that can act on your computer, so it assumes the model can be wrong or be tricked, and checks every step.

## What it protects against

| Risk | What Kestrel does |
|---|---|
| A command or file step that would damage the computer or reach secrets | Every tool call is checked by the policy in `src/safety`: SAFE runs, REVIEW (routine) is decided by the mode, ASK waits for your click, BLOCK never runs in any mode. Letter case, trailing dots, wildcards, links, nested shells, variables and Windows `cmd` syntax are all followed. |
| Prompt injection from a web page | Fetched text is marked untrusted. In Auto, from then on every routine step that could act on it (a command, a write, a skill, opening something) asks, and so does sending anything out while your files are in the chat. In Ask every time, every action asks. |
| Your data leaking out | In Auto, once your files, notes or command output are in the chat, sending out a lot of text, or anything while outside text is also in the chat, asks first; what looks like a key or card number is never sent, in any mode. In Ask every time, any step that sends data out asks. Web fetches only reach public addresses, every redirect is re-checked, and connections are pinned to the address that was checked. |
| Approval tricks | A yes is bound to the exact tool and arguments, works once and expires after five minutes. No answer is a no. |
| Another program or website driving Kestrel | The server listens on 127.0.0.1 only, needs a per-launch token (HttpOnly, SameSite=Strict cookie), checks the Host header and the Origin of every write, and serves a strict CSP. The MCP endpoint needs its own per-launch bearer token and only answers while a turn is running. |
| A brain using its own tools | Claude Code runs with no built-in tools, no settings files and only Kestrel's MCP server; any other tool is denied. Codex runs with its shell, patch, browser and web tools switched off, in a read-only sandbox, with your other MCP servers disabled; if it starts one of its own tools anyway, the run is stopped. |
| Keys ending up where they shouldn't | API keys live in the macOS Keychain, Windows DPAPI or the Linux Secret Service, travel on stdin, and are stripped from the environment of every command. Facts that look like keys, passwords or card numbers are refused by memory. |
| A fake sign-in page | Settings starts each provider's own sign-in and opens only https pages on claude.ai, claude.com, anthropic.com, openai.com or chatgpt.com. The logins stay in the providers' own stores; Kestrel only asks whether you're signed in. |
| Another program opening or driving the app | A second launch can only ask the running copy for a window, using a random key kept in a file only you can read (`instance.json`, mode 0600). Every other route still needs the per-launch cookie. |
| A tampered embedding model | The built-in model is pinned to one revision and every file is checked against its SHA-256 before it's saved; it then loads from disk only, never from the network. A file that doesn't match is never used. |
| A tampered update | Kestrel only updates from the latest release of sannge/Kestrel on GitHub, over https, and only from that release's own download address. The file must match the release's `SHA256SUMS.txt`; it's saved in Kestrel's data folder, which tools can't write to, and checked again just before it runs. A git checkout never updates itself. |
| A tool rewriting Kestrel itself | The installed app (`Kestrel.app`, `%LOCALAPPDATA%\Programs`) and Kestrel's data folder are on the no-write list, so a tool step can't change the code that checks it. |
| A brain misusing the screen | Every click and keystroke names what it touches; in Auto, Send, Submit, Pay or Delete-type controls and keys like Enter ask first, and in Ask every time every look and step asks. Password apps are never looked at; terminals, System Settings, security prompts and Kestrel's own window are never clicked or typed in; password boxes are yours to fill; and if another window comes to the front, the step is not done. What was on the screen is marked untrusted, like web text. The screen helper decides nothing itself, and Kestrel's own marks and the ask box never show in screen pictures. |
| Your own tool servers | Each tool from `mcp.json` asks before it runs unless you list it under `allow`, counts as sending data out, and its reply is marked untrusted. Their keys come from the keychain, never the file. |
| A local model sending your words elsewhere | If a model on your computer is chosen and isn't running, Kestrel shows an error; it never falls back to a cloud model by itself. |
| Covering tracks | Every check and result is written to a hash-chained log in Kestrel's own folder, which tools can't write to. `npm start -- audit` finds the first edited line. |

## Limits

- The shell policy is a careful static check, not a sandbox. Commands it can't follow ask you; read what you approve.
- On macOS, keys are saved with the `security` command, so another program running as you could read them with the same command. A signed helper would be stronger.
- The Codex safeguards rely on Codex's own feature switches, which OpenAI can change. Kestrel stops a run that shows its own tools, but that check happens as the step starts.
- Anything you approve runs with your permissions, and so does every routine step in Auto. The tiers are static rules, not a model reading your intent; Ask every time is there if you'd rather see each step.
- **Allow everything** asks nothing: only the hard blocks still stop a step. A page or file in the chat could then steer Kestrel into deleting, sending or paying. Backups, the log and Stop help you see and undo it, but a sent message or a payment can't be taken back.
- A model on your computer is only as private as the server you point it at: an address on another machine sends your words there.
- The talk and wake-word listening use your computer's own speech recognition; on a Mac it runs on the device when the Mac supports that.
- Updates are only as safe as the GitHub account that publishes them: the checksums come from the same release, so someone who took over the account could publish a matching bad one. Turn on two-factor sign-in for that account, or turn off updates in Settings.
- The installers and the `.dmg` and `.exe` aren't code-signed (the Mac app is only ad-hoc signed), so your computer can't confirm who made them. The one-line installers download the latest code from GitHub over https, and each release lists SHA-256 checksums. Read `install/install.sh` or `install/install.ps1` before you run them if you want to see what they do.

## Reporting

Please open a private security advisory on GitHub rather than a public issue.
