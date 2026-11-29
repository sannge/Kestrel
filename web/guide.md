Kestrel is your assistant on this computer. It thinks with the AI you choose, works with your files, notes, apps and screen, and checks every step it takes before it runs. Open a topic below to see what to do.

## Start here

1. Open **Settings** (the gear at the top right).
2. Under **Thinks with**, pick your AI: your Claude subscription, your ChatGPT subscription, a Claude API key, Gemini (a free key) or a model on this computer.
3. Press **Sign in** next to Claude or ChatGPT and finish in your browser, or paste your Gemini or Claude API key. Press **Test** to check it works.
4. Pick how much Kestrel asks you under **Permissions** (Auto is the default).
5. Press **Save**, close Settings, and type what you need in the box at the bottom.

Kestrel never sees your passwords: Claude and ChatGPT keep their own logins, and keys go into your system keychain.

## Chat

- Type in the box at the bottom and press **Enter** (Shift+Enter for a new line).
- **Stop** halts what Kestrel is doing. **New** starts a fresh chat; the old one is forgotten.
- Answers can include tables, charts, timelines and maths.
- Ask in plain words, like "tidy my Downloads folder by type", "what did I note about the car?" or "sum up this PDF".

## The Steps panel

The list icon at the top shows **Steps**: every tool Kestrel used, what it touched and whether it ran, waited for you or was refused. A step waiting for you shows **Yes** and **No**. A yes covers that one step, once. Not answering is a no.

## Permissions: how much Kestrel asks

Choose in **Settings > Permissions**. It counts from the next step.

| Mode | What happens |
|---|---|
| **Auto** (default) | Routine steps just happen. Destructive or risky ones ask you first. |
| **Ask every time** | Every step that changes, runs or sends something asks. |
| **Read only** | Kestrel only reads, searches and looks. |
| **Allow everything** | Nothing asks. It warns you when you turn it on, and the Steps panel shows a badge. |

In Auto:

- **Just happen:** reading and searching, looking at the screen, memory, opening files and apps, edits in your notes and project folders, plain clicks and typing, scripts, builds, commits and normal pushes, plain downloads.
- **Ask first:** deleting, overwriting files outside your notes and projects, installing software, force-pushing or throwing away git work, changing permissions or system settings, ssh and uploads, sending messages, paying, and Send, Submit, Pay or Delete buttons on the screen.
- **Never, in any mode:** admin rights, wiping disks, keychains, startup jobs, password apps, your keys and Kestrel's own files.

If a web page or a file Kestrel read could be steering it, routine steps that could act on that text ask too. Anything that looks like a leak of your data asks.

## Undo and the record

- Before Kestrel replaces a file, it keeps the old copy for a month in its own **backups** folder. The step's result says where.
- Every step and every mode change goes into a log that shows if anyone edits it. The Memory panel shows whether the log is intact.
- To stop Kestrel anywhere, press **Ctrl+Alt+Esc** (Control+Option+Esc on a Mac), use **Stop** in the window, or choose **Stop** from the Kestrel icon in the menu bar or notification area.

## Memory and notes

- Your notes are plain Markdown files in the notes folder chosen in Settings (Documents/Kestrel Notes at first).
- The Memory panel (the magnifier at the top) searches them by meaning as well as by word: "vehicle" finds your note about the car.
- Say "remember that my passport expires in May" to save a fact, or "forget the passport fact" to remove it. Passwords and card numbers are never saved.
- An `AGENTS.md` file in your notes folder tells Kestrel about you and how you like things done, in every chat.
- Put source files you never want changed in the notes' `_raw` folder: Kestrel can read them but never change them.

## Skills

A skill is a saved how-to that Kestrel follows, like the steps for your weekly report. Say "save this as a skill called weekly-report", then later "do my weekly report". Skills live in your notes folder under `Skills`, one folder each with a `SKILL.md`, so you can edit them yourself.

## Reminders and scheduled tasks

- "Remind me at 5 to call Sam" or "every weekday at 9, remind me to stand up" shows a desktop notification.
- "Every Monday at 8, sum up my inbox note" runs Kestrel on its own. While it runs alone, any step that would need you is skipped, and it tells you what's waiting.
- "What's scheduled?" lists them, and "cancel the Monday task" removes one.

## Your screen

| Key | Mac | Windows |
|---|---|---|
| Talk | Control+Option+Space | Ctrl+Alt+Space |
| Ask box | Control+Option+K | Ctrl+Alt+K |
| Show this window | Control+Option+S | Ctrl+Alt+S |
| Stop | Control+Option+Esc | Ctrl+Alt+Esc |
| Circle to ask | hold Control+Command and drag | |

- **The ask box** floats over any app. Type "what's this?" and the answer appears in the box. Esc closes it.
- **Circle to ask** (Mac): hold Control+Command, drag a ring around something, and ask about just that part.
- Kestrel can **look** at your screen, **point** and **draw** on it, and **click, type, press keys and scroll** one step at a time. It never touches terminals, System Settings, security prompts, password apps or its own window, and it stops if a different window comes to the front.
- **The halo** sits beside your pointer and moves with it, at the same moment, with no trailing. A teal arc sweeps round it while Kestrel works, a label says what it's doing, and when Kestrel points at something the halo glides there. It never shows in screen pictures. Turn it off in Settings with **Show what Kestrel is doing beside the pointer**.
- On a Mac, Settings shows whether Screen Recording and Accessibility are on, and **Allow** asks macOS for them. Windows needs nothing.

## Talking

- Press the talk key (Ctrl+Alt+Space, or Control+Option+Space on a Mac), speak, and Kestrel answers out loud with the AI you chose.
- Or choose **Gemini Live** in Settings for a live voice conversation; the microphone button by the chat box starts it.
- **"Hey Kestrel"** listens hands-free. It's off until you turn it on, and nothing is sent until you say it.

## Your own tools (MCP servers)

1. Open **Settings > Tool servers** and press **Edit the list**. It opens `mcp.json`, written the same way as Claude's.
2. If a server needs a key, type its name and the key under the list and press **Save key**, then write `keychain:NAME` where the key goes in `mcp.json`. The key stays in your system keychain, never the file.
3. Press **Reconnect**. Settings shows whether each server connected.

Their tools join Kestrel's and go through the same checks: in Auto, tools that only read run, and ones that send, pay or delete ask. List a tool you trust under `allow` to always run it. What they send back is treated like web text.

## A model on this computer

Install Ollama or LM Studio, download a model that can use tools (such as `qwen3`), then pick **A model on this computer** in Settings, enter its address (`http://127.0.0.1:11434/v1` for Ollama) and press **Test**. Nothing you say leaves your computer, and Kestrel never switches to a cloud model by itself.

## When something goes wrong

- **"Not signed in"**: open Settings, press **Sign in** next to your AI, then **Test**.
- **A local model doesn't answer**: make sure Ollama or LM Studio is running, then press **Test**.
- **The screen keys do nothing (Mac)**: turn Kestrel on under System Settings > Privacy & Security > Screen Recording and Accessibility, then reopen Kestrel.
- **A step was refused**: the Steps panel says why. Change the mode in Settings if you want Kestrel to do more on its own.
- **Kestrel is busy and won't stop**: press Ctrl+Alt+Esc, or quit it from the menu bar or notification area icon.
