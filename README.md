# Kestrel

[![ci](https://github.com/sannge/Kestrel/actions/workflows/ci.yml/badge.svg)](https://github.com/sannge/Kestrel/actions/workflows/ci.yml)
![macOS and Windows](https://img.shields.io/badge/desktop-macOS%20%7C%20Windows-2f6f5e)
![Node 22.18+](https://img.shields.io/badge/node-22.18%2B-3c873a)
[![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A personal AI assistant that lives on your own Mac or Windows PC. It thinks with **your Claude or ChatGPT subscription**, a free **Gemini** key or **a model on your own computer**. It sees your screen and points at things, talks and listens, remembers your notes with **SQLite**, and every step it takes on your computer goes through one safety door that checks it, asks you when it's risky, and records it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/main-dark.png">
  <img alt="Kestrel's window: a memory search for when the vehicle needs maintenance, steps on the right where reads, a command and a note edit ran in Auto, and replacing budget.txt waits for your yes" src="docs/screenshots/main.png">
</picture>

<sub>The real app in Auto, rendered in CI with demo notes: a search, a read, a command and a note edit ran straight away (the note was backed up first), and replacing a file outside your notes and projects waits for your yes.</sub>

<img alt="Kestrel on a Mac: the glowing halo moves with the pointer across an invoice saying what it's doing, rings the total with &quot;Adds up: $1,240&quot;, underlines the due date and points at it, then boxes the Send button with &quot;Send asks you first&quot; and an arrow" src="docs/screenshots/overlay.gif" width="760">

<sub>On a real Mac: a glowing halo moves with your pointer and says what Kestrel is doing, then Kestrel rings, underlines, points and boxes parts of the screen. More in [On your screen](#on-your-screen).</sub>

New to it? Press **?** at the top of the window for the built-in guide: what Kestrel does and what to do for each feature. It's the same text as [web/guide.md](web/guide.md).

## Highlights

| | |
|---|---|
| **🔑 Your choice of brain**<br/>Your Claude or ChatGPT subscription (signed in on each provider's own page), a Claude API key, a free Gemini key, or Ollama and LM Studio on your own computer. | **👀 Sees your screen**<br/>Ask "what's this?" and it looks, points, rings and draws on the screen, and clicks or types one step at a time, asking you first. |
| **🎙️ Talk to it**<br/>Press a key and talk: your computer's own speech, with whichever brain you chose. "Hey Kestrel" if you turn it on. Or Gemini Live. | **⌨️ Ask from anywhere**<br/>A small ask box over any app, a talk key and a show key. On a Mac, circle something to ask about just that. |
| **🧠 Remembers your notes**<br/>Plain Markdown, indexed in SQLite by words and by meaning, with a small model that runs on your computer. Your `AGENTS.md` and skills shape every chat. | **🧩 Your own tools**<br/>Add MCP servers in `mcp.json`, keep how-tos as skills, and set reminders and scheduled tasks. All of it goes through the same door. |
| **🛡️ One safety door**<br/>Every tool call is checked. In **Auto** (the default), routine steps just happen and only destructive or risky ones ask; the worst never run. Changed files are backed up, and every step is logged. | **🖥️ A real desktop app**<br/>A .dmg or .exe download, or a one-line install. It waits in the menu bar or notification area, can open when you log in, and runs one copy. |

## Install

**Download the app** (no Node.js needed):

| | |
|---|---|
| **macOS** (Apple silicon) | [Kestrel-mac-arm64.dmg](https://github.com/sannge/Kestrel/releases/latest/download/Kestrel-mac-arm64.dmg): open it and drag Kestrel to Applications. |
| **Windows** (x64) | [Kestrel-Setup.exe](https://github.com/sannge/Kestrel/releases/latest/download/Kestrel-Setup.exe): run it. No admin rights needed. |

They aren't code-signed yet, so the first open asks you to confirm. On a Mac, open Kestrel once, then go to **System Settings > Privacy & Security** and click **Open Anyway**. On Windows, click **More info > Run anyway**. Each release lists SHA-256 checksums in `SHA256SUMS.txt`.

**Or install with one line**, which also works on Intel Macs. You need [Node.js 22.18 or newer](https://nodejs.org) (the LTS is fine).

macOS (Terminal):

```sh
curl -fsSL https://raw.githubusercontent.com/sannge/Kestrel/main/install/install.sh | bash
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/sannge/Kestrel/main/install/install.ps1 | iex
```

Kestrel appears in Applications and on the Desktop on a Mac, and in the Start menu and on the Desktop on Windows. Kestrel updates itself: every few hours it looks for a newer release here, checks the download against the release's checksums, and installs it the next time it's idle. Turn that off in **Settings > Updates**. Running the same line again, or downloading the newer release, also updates it. It takes about 1 GB of disk on a Mac and 1.1 GB on Windows, mostly the Claude and ChatGPT sign-in programs, which come with it so there's nothing else to install. Your notes, settings and keys are never touched by an install or an update.

**Uninstall** a one-line install:

```sh
curl -fsSL https://raw.githubusercontent.com/sannge/Kestrel/main/install/install.sh | bash -s -- --uninstall
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/sannge/Kestrel/main/install/install.ps1))) -Uninstall
```

If you used the downloads, drag Kestrel.app to the Trash on a Mac, or remove it from **Settings > Apps** on Windows (that works for the one-line install too). Your settings and history stay in Kestrel's data folder until you delete it.

Both installers are short scripts you can read first: [install.sh](install/install.sh), [install.ps1](install/install.ps1). CI runs them, and builds and installs the .dmg and .exe, on every commit on a fresh Mac and Windows machine: it launches the app from its icon, updates it while it's running and uninstalls it.

## Set up, all in Settings

Open **Settings** (the gear at the top). No terminal needed.

<img alt="Kestrel's Settings: the brain it thinks with, the Permissions mode set to Auto, and Claude sign-in with a Test button" src="docs/screenshots/settings.png" width="760">

| Row | What it does |
|---|---|
| **Thinks with** | Your Claude subscription, your ChatGPT subscription, a Claude API key, Gemini, or a model on your computer. Every choice uses the same safety door. |
| **A model on this computer** | The address of Ollama or LM Studio (`http://127.0.0.1:11434/v1` for Ollama) and a model that can use tools, such as `qwen3`. **Test** checks the server has it. Pick one that can see pictures to use the screen. It never switches to a cloud model by itself. |
| **Claude subscription** | **Sign in** opens Claude's own sign-in page in your browser. **Test** makes Claude read a throwaway file through Kestrel's tools and checks the answer. |
| **ChatGPT subscription** | The same, with ChatGPT's own sign-in page. |
| **Gemini key** | Free from [Google AI Studio](https://aistudio.google.com/apikey). Paste it once; it goes to your system keychain and is never shown again. It's used for Gemini as a brain and for Gemini Live voice. **Test** opens a short voice session. |
| **Voice** | Talk with the brain you chose, using your computer's own speech, or with Gemini Live. **"Hey Kestrel"** listens hands-free; it's off until you turn it on. |
| **Screen** | On a Mac, **Allow** asks for Screen Recording and Accessibility; turn Kestrel on in System Settings when it opens. Also the halo by the pointer, and opening Kestrel when you log in. |
| **Memory search** | Built-in model, your own embeddings server (Ollama, LM Studio), or basic. **Test** embeds one sentence. |
| **Claude API key** | Optional, for the Claude API brain instead of a subscription. |

Kestrel never sees your passwords or sign-in tokens: each provider's own program keeps the login, and Kestrel only asks whether you're signed in.

<img alt="Kestrel's Settings: the notes folder, the built-in memory search model, and your own tool servers with Edit the list, Reconnect and Save key" src="docs/screenshots/settings-memory.png" width="760">

<img alt="Kestrel's Settings: talking with the chosen brain and the wake word, the Mac screen permissions with both turned on, the keys, the halo by the pointer and open at login" src="docs/screenshots/settings-screen.png" width="760">

## On your screen

<img alt="The total ringed and labelled, the due date underlined with the pointer beside it saying it's due in two weeks" src="docs/screenshots/overlay-marks.png" width="375"> <img alt="The Send button boxed with &quot;Send asks you first&quot;, an arrow to it, and the halo by the pointer saying &quot;Waiting for your yes&quot;" src="docs/screenshots/overlay.png" width="375">

Recorded on a Mac by `scripts/overlay-demo.ts` in CI. Kestrel's marks normally never show in screen pictures, so only that recording turns them on.

| Key | Mac | Windows |
|---|---|---|
| Talk | <kbd>⌃</kbd> <kbd>⌥</kbd> <kbd>Space</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Space</kbd> |
| Ask box | <kbd>⌃</kbd> <kbd>⌥</kbd> <kbd>K</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>K</kbd> |
| Show the window | <kbd>⌃</kbd> <kbd>⌥</kbd> <kbd>S</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>S</kbd> |
| Stop what Kestrel is doing | <kbd>⌃</kbd> <kbd>⌥</kbd> <kbd>Esc</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Esc</kbd> |
| Circle to ask | hold <kbd>⌃</kbd> <kbd>⌘</kbd> and drag | |

- **The ask box** floats over whatever you're using and the answer streams into it. It never becomes the front app and never shows in screen pictures, so "what's this?" is about the app beneath it.
- **Looking** takes one picture of the screen the pointer is on. Password apps are never looked at.
- **Pointing and drawing** (a pointer, rings, boxes, arrows, labels) only mark your own screen, so they don't ask. They never show in screen pictures either.
- **Clicking and typing** are done one step at a time, naming what they touch. In Auto, a click on a Send, Submit, Pay or Delete-type control, or a key like Enter, asks first. Terminals, System Settings, security prompts, password apps and Kestrel's own window are never touched, and if a different window comes to the front the step stops.
- **The halo** sits beside your pointer and moves with it, at the same moment, with no trailing. A teal arc sweeps round it while Kestrel works, a label says what it's doing, and when Kestrel points at something the halo glides there. It never shows in screen pictures. Turn it off in Settings with **Show what Kestrel is doing beside the pointer**.
- **Permissions on a Mac**: Settings shows whether Screen Recording and Accessibility are on, and its **Allow** buttons ask macOS for them. Windows needs none.

## Your notes, tools and skills

```
Kestrel Notes/
├── AGENTS.md          your standing notes for Kestrel, read at the start of every chat
├── Skills/<name>/SKILL.md   how-tos any brain can follow (the same layout as Claude's skills)
├── _raw/              source material: always read-only to Kestrel
└── …                  everything else, searched by words and meaning
```

**Your own MCP servers** go in `mcp.json` in Kestrel's data folder (`~/Library/Application Support/Kestrel` on a Mac, `%APPDATA%\Kestrel` on Windows), in Claude's format:

```jsonc
{
  "mcpServers": {
    "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], "env": { "GITHUB_TOKEN": "keychain:github" } },
    "docs":   { "url": "https://example.com/mcp", "allow": ["search"] }
  }
}
```

In Auto, their tools whose names only read (get, list, search) run, tools that send, post, pay or delete ask, and the rest are routine; in Ask every time each one asks unless you list it under `allow`, and what it sends back is treated like web text. A value written `keychain:NAME` comes from your system keychain, so keys never sit in the file. Settings lists each server and whether it connected.

**Reminders and scheduled tasks**: ask "remind me at 5 to call Sam" or "every weekday at 9, sum up my inbox note". A reminder just tells you. A task runs Kestrel on its own; while it runs, any step that would need your yes is refused, and so is any routine step Auto would otherwise run.

## How memory works

Your notes stay plain Markdown files you can read and edit anywhere. Kestrel keeps an index of them in one SQLite file and searches it two ways at once: by the words in your question (FTS5) and by what it means (vectors in sqlite-vec). The two rankings are merged, so typos, synonyms and paraphrases still find the note.

The meaning side needs an embedding model. Pick one in Settings:

| Choice | How it works | Good for |
|---|---|---|
| **Built-in** (default) | bge-small-en-v1.5, a 34 MB model that runs inside Kestrel. Downloaded once on first use, pinned to one version and checked against its SHA-256 before it's used. | Most people. Your notes never leave your computer. |
| **Your own server** | Any OpenAI-compatible embeddings endpoint, such as Ollama at `http://127.0.0.1:11434/v1` with `nomic-embed-text`. | A bigger or multilingual model. |
| **Basic** | Word hashing, no model at all. | Fully offline from the first second. |

Changing the model rebuilds the index from your notes automatically.

**Measured**, on 56 questions over 25 notes, 16 of them paraphrases that share no words with their note (like "vehicle maintenance" for a note about a Civic's oil change). `npm run bench:memory` runs it; CI runs it on every commit.

| | Right note in the top 5 | Paraphrases in the top 5 |
|---|---|---|
| Plain word matching | 73% | 19% |
| Kestrel, basic | 82% | 38% |
| **Kestrel, built-in model** | **96%** | **88%** |

## How much it asks

Pick a mode in **Settings > Permissions**. It counts from the next step.

<img alt="Kestrel's built-in guide with the Permissions topic open: the four modes and what just happens, what asks first and what never runs in Auto" src="docs/screenshots/guide.png" width="760">

| Mode | What happens |
|---|---|
| **Auto** (default) | Safe and routine steps just happen. Destructive or risky ones ask you first. |
| **Ask every time** | Every step that changes, runs or sends something asks. |
| **Read only** | Kestrel reads, searches and looks, and refuses anything that would change something. |
| **Allow everything** | Nothing asks. Off until you turn it on, with a warning, and the window shows a badge while it's on. |

In Auto, the steps fall into three tiers:

- **Just happen:** reading, searching, looking at the screen, pointing and drawing, memory, opening files and apps, edits in your notes and in project folders (a folder under git), plain clicks and typing, running scripts and builds, commits and normal pushes, plain downloads, saving skills and scheduled tasks, and tool-server tools whose names only read.
- **Ask first:** deleting, overwriting files outside your notes and projects, installing or removing software (`npm install`, `npx`, `brew`, `pip`), force-pushing or throwing away git work, changing permissions or system settings, stopping programs, ssh and uploads, removing a skill, sending messages, posting, paying or deleting through a tool server, and Send, Submit, Pay or Delete on the screen.
- **Never run, in any mode:** admin rights, disks, keychains, startup and background jobs, password apps, your keys, and Kestrel's own files.

Between the first two, a classifier decides and writes its reason to the log. Text from a web page or a file in the chat makes a routine step that could act on it (a command, a write, a skill) ask instead. Sending data out asks only when it looks like a leak: a lot of text going out while your files are in the chat, or your files and outside text in the chat together. Anything that looks like a key or card number never goes out. Scheduled tasks never auto-run a routine step.

Before Kestrel overwrites a file, it keeps the old copy in its own folder for a month (`backups/`), where no tool can change it. Every step, and every mode change, goes in the hash-chained log. **Stop** in the window, or <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Esc</kbd>, halts it in every mode.

## What every step goes through

```mermaid
flowchart LR
  you([You]) -->|type| ui[App window<br/>127.0.0.1 only]
  you -->|talk| live[Gemini Live<br/>one-use token]
  ui --> brain{Brain}
  you -->|keys · ask box · speech| helper[Screen helper<br/>Swift · C#]
  helper --> ui
  brain --> claude[Claude subscription]
  brain --> gpt[ChatGPT subscription]
  brain --> api[Claude API]
  brain --> gem[Gemini]
  brain --> local[Ollama · LM Studio]
  claude & gpt & api & gem & local & live -->|every tool call| door[[Session door<br/>validate · policy · mode · ask · timeout]]
  door -->|safe / your yes| tools[files · shell · web · memory · screen · your MCP servers]
  door -->|refused| no[blocked with a reason]
  door --> audit[(hash-chained<br/>audit log)]
  tools --> mem[(SQLite<br/>FTS5 + sqlite-vec)]
  mem --- emb[bge-small<br/>on your computer]
```

- **The policy.** Every file, shell, web and memory step is checked in `src/safety`: SAFE runs, REVIEW is the routine middle tier the mode decides, ASK waits for your click, BLOCK never runs. Letter case, trailing dots, wildcards, links, nested shells and Windows `cmd` syntax are all followed.
- **Taint tracking.** Kestrel tracks when your files or outside text are in the chat. In Auto, that raises only the risky steps (a likely leak, or a routine step outside text could be steering) to asking. Ask every time keeps the strict rule: with outside text in the chat, every action asks.
- **Approvals bound to the exact step.** A yes covers that tool with those arguments, once, for five minutes. No keyboard shortcut approves anything, so pasted text can't click yes for you.
- **One door for every brain.** Claude's and ChatGPT's own tools are switched off; they can only use Kestrel's, so switching brains never changes what's allowed.
- **Secrets stay out.** Commands run without your keys in their environment, keys can't be saved into notes, and the AI sign-ins and Kestrel's own app folder can't be read or changed by a tool.
- **A tamper-evident log.** Every check and result is chained by hash, so any edited, deleted or reordered entry is found.

## Design choices

**SQLite for memory.** One file, no server to run, and it ships inside Node 22, so nothing native to compile on Windows. Word and meaning search live in the same database. The notes are the source of truth, so the index can always be rebuilt.

**A local web window instead of Electron.** It's the same code on Mac and Windows with no build step, and it opens in Edge or Chrome's app mode with its own profile, so no extension or other tab can see it. It's locked down like a remote site: 127.0.0.1 only, a per-launch token in an HttpOnly cookie, host and origin checks against DNS rebinding and cross-site requests, and a strict CSP with no inline scripts.

**A small native helper for the screen.** Seeing, clicking, the keys, speech and the menu bar icon need the operating system's own APIs, so a short Swift program (Mac) and C# program (Windows) do only that, built at install time with the compiler the system already has. It decides nothing: it answers one JSON line at a time, and every step it's asked to take has already been through the door. Without it, Kestrel still works.

**No silent cloud fallback.** If you chose a model on your computer and it isn't running, Kestrel says so rather than sending your words to a cloud model, since keeping them on the computer is why you chose it.

**Subscriptions through the providers' own programs.** They handle sign-in and keep the login, so Kestrel never holds a password or token, and Kestrel's tools reach them over MCP so the policy can't be bypassed.

**A bundled model with an escape hatch.** The built-in model makes paraphrase search work with no setup and no data leaving the computer. Pinning it by checksum means a changed file is refused, and the endpoint option covers anyone who wants a bigger model.

**Packages built from the installers.** The `.dmg` and `.exe` are made by the same scripts as the one-line install, plus their own copy of Node, so there's one build to test and nothing extra to install. Signing them would remove the "confirm on first open" step but needs paid Apple and Windows certificates; the build is ready for that without other changes.

## Layout

```
install      the one-line installers and the .exe build (the .dmg is built by install.sh)
assets       app icons
src/safety   the policy: paths, shell lexer and rules, web addresses, taint, approvals
src/core     the session door, app state, talking, the ask box, Settings' connection tests
src/tools    files, shell, web, memory, screen, skills, reminders, your MCP servers
src/brains   Claude and ChatGPT subscriptions and sign-in, Claude API, Gemini and local models, MCP bridge
src/screen   the link to the native screen helper
native       the screen helper: Swift for the Mac, C# for Windows
src/memory   SQLite index over Markdown notes, embedding models
src/audit    hash-chained log
src/server   local server, app window, single running copy, Gemini Live tokens
web          the app window (no framework, no build)
bench        memory recall benchmark
scripts      size check, live check, model pinning, screenshots
docs         screenshots
```

## Develop

```sh
git clone https://github.com/sannge/Kestrel && cd Kestrel
npm ci
npm start            # opens the window
npm test             # everything, offline
npm run bench:memory -- --builtin
npm run check:live   # the same checks as the Test buttons, from a terminal
```

CI runs the tests three times over on Windows, macOS and Linux with Node 22.18 and 24, builds the screen helper on a Mac and on Windows and drives it there (a look, a point, a drawing, the box, speech), and runs the installers, the built-in model benchmark and the screenshots above.

See [SECURITY.md](SECURITY.md) for what Kestrel protects against and what it doesn't.

## License

MIT
