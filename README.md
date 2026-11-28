# Kestrel

[![ci](https://github.com/sannge/Kestrel/actions/workflows/ci.yml/badge.svg)](https://github.com/sannge/Kestrel/actions/workflows/ci.yml)
![macOS and Windows](https://img.shields.io/badge/desktop-macOS%20%7C%20Windows-2f6f5e)
![Node 22.18+](https://img.shields.io/badge/node-22.18%2B-3c873a)
[![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A personal AI assistant that lives on your own Mac or Windows PC. It thinks with **your Claude or ChatGPT subscription**, talks with **Gemini Live**, remembers your notes with **SQLite**, and every step it takes on your computer goes through one safety door that checks it, asks you when it's risky, and records it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/main-dark.png">
  <img alt="Kestrel's window: a memory search that found the car note from the word vehicle, steps on the right, and a request to replace a note waiting for your yes" src="docs/screenshots/main.png">
</picture>

<sub>The real app, rendered in CI with demo notes: memory search found the car note from "vehicle", a read ran straight away, and replacing a note waits for your yes.</sub>

## Highlights

| | |
|---|---|
| **🔑 Your own subscriptions**<br/>Sign in to Claude or ChatGPT from Settings with each provider's own page. Pick which one thinks in Settings; a Claude API key works too. | **🎙️ Talk to it**<br/>Gemini Live voice. Your key never leaves your computer: the session runs on a one-use token locked to Kestrel's tools. |
| **🧠 Remembers your notes**<br/>Plain Markdown, indexed in SQLite by words and by meaning, with a small model that runs on your computer. | **🛡️ One safety door**<br/>Every tool call is checked. Safe steps run, risky ones ask you once, dangerous ones never run. |
| **🧯 Leak and injection guard**<br/>Once your files are in the chat, sending anything out asks first. Once web text is in, every action asks first. | **🖥️ A real desktop app**<br/>A .dmg or .exe download, or a one-line install. An icon in Applications or the Start menu, one running copy, quits when you close it. |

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

Kestrel appears in Applications and on the Desktop on a Mac, and in the Start menu and on the Desktop on Windows. Run the same line again, or download the newer release, to update. It takes about 1 GB of disk on a Mac and 1.1 GB on Windows, mostly the Claude and ChatGPT sign-in programs, which come with it so there's nothing else to install. Your notes, settings and keys are never touched by an install or an update.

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

<img alt="Kestrel's Settings: Claude and ChatGPT sign-in with Test buttons, the Gemini key, and the memory search model" src="docs/screenshots/settings.png" width="760">

| Row | What it does |
|---|---|
| **Thinks with** | Your Claude subscription, your ChatGPT subscription, or a Claude API key. Every choice uses the same safety door. |
| **Claude subscription** | **Sign in** opens Claude's own sign-in page in your browser. **Test** makes Claude read a throwaway file through Kestrel's tools and checks the answer. |
| **ChatGPT subscription** | The same, with ChatGPT's own sign-in page. |
| **Gemini key** | Paste it once; it goes to your system keychain and is never shown again. **Test** opens a short voice session. |
| **Memory search** | Built-in model, your own embeddings server (Ollama, LM Studio), or basic. **Test** embeds one sentence. |
| **Claude API key** | Optional, for the Claude API brain instead of a subscription. |

Kestrel never sees your passwords or sign-in tokens: each provider's own program keeps the login, and Kestrel only asks whether you're signed in.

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

## What every step goes through

```mermaid
flowchart LR
  you([You]) -->|type| ui[App window<br/>127.0.0.1 only]
  you -->|talk| live[Gemini Live<br/>one-use token]
  ui --> brain{Brain}
  brain --> claude[Claude subscription]
  brain --> gpt[ChatGPT subscription]
  brain --> api[Claude API]
  claude & gpt & api & live -->|every tool call| door[[Session door<br/>validate · policy · taint · ask · timeout]]
  door -->|safe / your yes| tools[files · shell · web · memory]
  door -->|refused| no[blocked with a reason]
  door --> audit[(hash-chained<br/>audit log)]
  tools --> mem[(SQLite<br/>FTS5 + sqlite-vec)]
  mem --- emb[bge-small<br/>on your computer]
```

- **The policy.** Every file, shell, web and memory step is checked in `src/safety`: SAFE runs, ASK waits for your click, BLOCK never runs. Letter case, trailing dots, wildcards, links, nested shells and Windows `cmd` syntax are all followed.
- **Taint tracking.** Once your files or notes are in the chat, anything that sends data out asks first. Once web text is in the chat, every action asks first. That stops data leaks and prompt injection at the step where they would do harm.
- **Approvals bound to the exact step.** A yes covers that tool with those arguments, once, for five minutes. No keyboard shortcut approves anything, so pasted text can't click yes for you.
- **One door for every brain.** Claude's and ChatGPT's own tools are switched off; they can only use Kestrel's, so switching brains never changes what's allowed.
- **Secrets stay out.** Commands run without your keys in their environment, keys can't be saved into notes, and the AI sign-ins and Kestrel's own app folder can't be read or changed by a tool.
- **A tamper-evident log.** Every check and result is chained by hash, so any edited, deleted or reordered entry is found.

## Design choices

**SQLite for memory.** One file, no server to run, and it ships inside Node 22, so nothing native to compile on Windows. Word and meaning search live in the same database. The notes are the source of truth, so the index can always be rebuilt.

**A local web window instead of Electron.** It's the same code on Mac and Windows with no build step, and it opens in Edge or Chrome's app mode with its own profile, so no extension or other tab can see it. It's locked down like a remote site: 127.0.0.1 only, a per-launch token in an HttpOnly cookie, host and origin checks against DNS rebinding and cross-site requests, and a strict CSP with no inline scripts.

**Subscriptions through the providers' own programs.** They handle sign-in and keep the login, so Kestrel never holds a password or token, and Kestrel's tools reach them over MCP so the policy can't be bypassed.

**A bundled model with an escape hatch.** The built-in model makes paraphrase search work with no setup and no data leaving the computer. Pinning it by checksum means a changed file is refused, and the endpoint option covers anyone who wants a bigger model.

**Packages built from the installers.** The `.dmg` and `.exe` are made by the same scripts as the one-line install, plus their own copy of Node, so there's one build to test and nothing extra to install. Signing them would remove the "confirm on first open" step but needs paid Apple and Windows certificates; the build is ready for that without other changes.

## Layout

```
install      the one-line installers and the .exe build (the .dmg is built by install.sh)
assets       app icons
src/safety   the policy: paths, shell lexer and rules, web addresses, taint, approvals
src/core     the session door, app state, Settings' connection tests
src/tools    files, shell, web, memory
src/brains   Claude and ChatGPT subscriptions and sign-in, Claude API, MCP bridge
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

CI runs the tests three times over on Windows, macOS and Linux with Node 22.18 and 24, plus the installers, the built-in model benchmark and the screenshots above.

Not in Kestrel yet: skills, screen control and connecting your own MCP servers.

See [SECURITY.md](SECURITY.md) for what Kestrel protects against and what it doesn't.

## License

MIT
