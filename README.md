# Kestrel

A personal AI assistant for your own Mac or Windows PC. It thinks with **your Claude or ChatGPT subscription** (or the Claude API), talks with **Gemini Live**, remembers with **SQLite**, and every action it takes on your computer goes through one safety door that checks it, asks you when it's risky, and records it.

```mermaid
flowchart LR
  you([You]) -->|type| ui[App window<br/>127.0.0.1 only]
  you -->|talk| live[Gemini Live<br/>one-use token]
  ui --> brain{Brain}
  brain --> claude[Claude subscription<br/>Agent SDK]
  brain --> gpt[ChatGPT subscription<br/>Codex CLI]
  brain --> api[Claude API]
  claude & gpt & api & live -->|every tool call| door[[Session door<br/>validate · policy · taint · ask · timeout]]
  door -->|safe / your yes| tools[files · shell · web · memory]
  door -->|refused| no[blocked with a reason]
  door --> audit[(hash-chained<br/>audit log)]
  tools --> mem[(SQLite<br/>FTS5 + sqlite-vec)]
```

## Start

You need [Node.js 22.18+](https://nodejs.org).

```sh
git clone https://github.com/sannge/Kestrel && cd Kestrel
npm ci
npm start
```

Kestrel opens in its own window (Edge or Chrome in app mode, with its own profile). Pick a brain at the top:

| Brain | What you need |
|---|---|
| Claude (subscription) | Claude Code signed in once: `npm i -g @anthropic-ai/claude-code` then `claude` and log in |
| ChatGPT (subscription) | Codex CLI signed in once: `npm i -g @openai/codex` then `codex login` |
| Claude API | `npm start -- key anthropic` (saved in your system keychain) |
| Voice (Gemini Live) | `npm start -- key gemini`, then press the mic button |

Check that each one really works on your machine: `npm run check:live`. It signs in with your own logins, makes each brain read a test file through Kestrel's tools, opens a Gemini voice session, and prints PASS, FAIL or SKIP. It never prints a key.

## How it compares with Jarvis

Measured, not claimed: both benchmarks run in CI.

| | Jarvis | Kestrel |
|---|---|---|
| Jarvis's own safety test cases (421) | its baseline | **0 looser**, 415 identical, 6 stricter (`npm run bench:jarvis`) |
| Finding the right note in the top 5 (40 questions, typos included) | 95% with word matching | **100%**, words + meaning in SQLite (`npm run bench:memory`) |
| Thinks with | its own setup | Claude subscription, ChatGPT subscription or Claude API, switchable mid-day |
| Every action | checked by its policy | checked by the same policy, plus taint tracking, one-shot approvals and a tamper-evident log |

What Kestrel adds on top of the policy:

- **Taint tracking.** Once your files or notes are in the chat, anything that sends data out asks first. Once web text is in the chat, every action asks first. That's the pattern behind data leaks and prompt injection, stopped at the step where it would do harm.
- **Approvals bound to the exact step.** A yes covers that tool with those arguments, once, for five minutes. No keyboard shortcut approves anything, so pasted text can't click yes for you.
- **A hash-chained audit log.** `npm start -- audit` tells you whether any past entry was edited, deleted or reordered, and where.
- **Secrets stay out.** Commands run without your API keys in their environment, keys can't be saved into notes, and AI logins (`~/.claude`, `~/.codex`) are never readable by a tool.
- **One door for every brain.** Claude Code's and Codex's own tools are switched off; they can only use Kestrel's, so switching brains never changes what's allowed.

Jarvis still has things Kestrel doesn't yet: skills, screen control, drawing and external MCP servers. Its macOS keychain access goes through a signed helper, which is stronger than the `security` command Kestrel uses.

## Design choices

**SQLite for memory (node:sqlite + FTS5 + sqlite-vec).** One file, no server to run, and it ships inside Node 22, so nothing native to compile on Windows. Word search and meaning search live in the same database and are merged by rank fusion, which is why typos and paraphrases still find the note. Your notes stay plain Markdown, so you can read and edit them anywhere; the database is just an index and rebuilds itself.

**A localhost web UI instead of Electron or Tauri.** It is the same code on Mac and Windows with no build step, and updates are a `git pull`. It is locked down like a remote site: 127.0.0.1 only, a per-launch token in an HttpOnly cookie, host and origin checks against DNS rebinding and cross-site requests, and a strict CSP with no inline scripts.

**Subscriptions through their official CLIs.** The Claude Agent SDK and Codex CLI use the logins you already have, so Kestrel never sees or stores your password or token. Their built-in tools are off and Kestrel's tools reach them over MCP, so the policy can't be bypassed by picking a different brain.

**Gemini Live with a one-use token.** Your Gemini key never leaves your computer: Kestrel asks Google for a token that works once, for 30 minutes, locked to Kestrel's own instructions and tools. Voice tool calls come back through the same door as typed ones.

## Layout

```
src/safety   the policy: paths, shell lexer and rules, web addresses, taint, approvals
src/core     the session door and app state
src/tools    files, shell, web, memory
src/brains   Claude subscription, ChatGPT subscription, Claude API, MCP bridge
src/memory   SQLite index over Markdown notes
src/audit    hash-chained log
src/server   local server, app window, Gemini Live tokens
web          the app window (no framework, no build)
bench        Jarvis conformance and memory recall
```

`npm test` runs everything offline. CI runs it three times over on Windows, macOS and Linux.

See [SECURITY.md](SECURITY.md) for what Kestrel protects against and what it doesn't.

## License

MIT
