# Security

Kestrel runs AI models that can act on your computer, so it assumes the model can be wrong or be tricked, and checks every step.

## What it protects against

| Risk | What Kestrel does |
|---|---|
| A command or file step that would damage the computer or reach secrets | Every tool call is checked by the policy in `src/safety`: SAFE runs, ASK waits for your click, BLOCK never runs. Letter case, trailing dots, wildcards, links, nested shells, variables and Windows `cmd` syntax are all followed. |
| Prompt injection from a web page | Fetched text is marked untrusted. From then on, every action in that chat asks first. |
| Your data leaking out | Once your files, notes or command output are in the chat, any step that sends data out asks first. Web fetches only reach public addresses, every redirect is re-checked, and connections are pinned to the address that was checked. |
| Approval tricks | A yes is bound to the exact tool and arguments, works once and expires after five minutes. No answer is a no. |
| Another program or website driving Kestrel | The server listens on 127.0.0.1 only, needs a per-launch token (HttpOnly, SameSite=Strict cookie), checks the Host header and the Origin of every write, and serves a strict CSP. The MCP endpoint needs its own per-launch bearer token and only answers while a turn is running. |
| A brain using its own tools | Claude Code runs with no built-in tools, no settings files and only Kestrel's MCP server; any other tool is denied. Codex runs with its shell, patch, browser and web tools switched off, in a read-only sandbox, with your other MCP servers disabled; if it starts one of its own tools anyway, the run is stopped. |
| Keys ending up where they shouldn't | API keys live in the macOS Keychain, Windows DPAPI or the Linux Secret Service, travel on stdin, and are stripped from the environment of every command. Facts that look like keys, passwords or card numbers are refused by memory. |
| Covering tracks | Every check and result is written to a hash-chained log in Kestrel's own folder, which tools can't write to. `npm start -- audit` finds the first edited line. |

## Limits

- The shell policy is a careful static check, not a sandbox. Commands it can't follow ask you; read what you approve.
- On macOS, keys are saved with the `security` command, so another program running as you could read them with the same command. Jarvis's signed helper is stronger here.
- The Codex safeguards rely on Codex's own feature switches, which OpenAI can change. Kestrel stops a run that shows its own tools, but that check happens as the step starts.
- Anything you approve runs with your permissions.

## Reporting

Please open a private security advisory on GitHub rather than a public issue.
