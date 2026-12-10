# Takamul — تكامل

> *Takamul* (Arabic: تكامل) means **integration** — and, at its root, a team whose members complete one another. That is the whole idea: your chat surfaces, your terminal, and a squad of AI coding agents, integrated into one conversation.

Drive Claude Code from Slack or Telegram. Takamul is a small daemon that runs on your own machine: mention the bot in a thread and it spawns a Claude Code session in the project directory you mapped to that channel, streams the agent's progress back into the thread as a live-updating message, and keeps the conversation going — replies in the same thread resume the same session, even after a daemon restart.

Everything runs locally. Your code never leaves your machine, there is no hosted service, no public webhook endpoint, and no tunnel: Slack is connected over Socket Mode (an outbound WebSocket) and Telegram over long polling.

## What it looks like

```
you      @takamul run the tests and fix whatever fails
takamul  ▍ working…
         ⚙︎ Bash: npm test
         ⚙︎ Edit: src/parser.ts
         ⚙︎ Bash: npm test
         Two tests were failing because the date parser ignored
         timezones. Fixed and all 14 tests pass now.
         ✓ 48s · $0.12
you      (in the same thread) now commit that
takamul  ▍ working…   ← same session, full context kept
```

## Requirements

- Node.js 20 or newer
- [Claude Code](https://claude.com/claude-code) installed and logged in (takamul drives it through the Claude Agent SDK, using your existing login)
- A Slack workspace where you can create an app, a Telegram bot from @BotFather, or both

## Install

```sh
npm install -g takamul
```

## Setup

```sh
takamul init    # interactive: tokens, allowlist, channel-to-directory mapping
takamul start   # run the daemon (foreground)
takamul status  # see active sessions
```

### Local web UI (no tokens needed)

The fastest way to try takamul — or to test a change — is the built-in web connector. It serves a small chat page on `127.0.0.1` and runs through exactly the same pipeline as the real platforms:

```json
{
  "agent": { "allowedWorkdirs": ["~/projects"] },
  "web": { "port": 8787, "cwd": "~/projects/my-app" }
}
```

Run `takamul start` and open http://127.0.0.1:8787. Each browser session is its own thread with its own resumable agent session; the page streams tool activity and output live.

The session screen works like a group chat with your agents: avatars and join events, `@agent` mentions highlighted, and the session name is editable in the header (click it to rename — "Dev Squad", say). Finished replies collapse their tool telemetry behind a **Show output** toggle; each reply also carries a **Terminal** button (copies the `takamul chat <thread>` attach command) and a **Stop** button while it is still streaming. **Close session** stops every agent in the thread and archives it out of the Flight Log — the transcript stays reachable by URL, and sending a new message reopens the thread with fresh sessions.

### Working on your own projects

takamul discovers git repositories under `agent.allowedWorkdirs` (downward only, up to three levels — point it at a folder of repos, not at `~`). In the web UI a project picker in the header chooses which repo a new session works in; `web.cwd` is optional and, when set, acts as the default so the picker is skipped. In any thread, on any platform:

| Command | Effect |
|---|---|
| `/cd <project-name>` or `/repo <name>` | switch this thread to a discovered project |
| `/cd <path>` | switch to an explicit path (must be inside `allowedWorkdirs`) |

Switching only works while the thread is idle, and every directory — picked, defaulted, or `/cd`-ed — is validated against `allowedWorkdirs` (fail closed).

#### Pick any folder manually

The project dropdown's **"⋯ Browse folder…"** entry opens a folder browser served by the daemon — navigate anywhere on the machine and click **Use this folder**. On macOS, **Open Finder dialog…** pops a real native Finder chooser instead. (A browser-style upload picker can't do this job: web pages are never told the filesystem path of a folder you select, only its contents — so the daemon provides the picker.)

A manually chosen folder is an explicit **grant**: it's added to the working-directory allowlist, appears in the dropdown as a `▸` entry, and persists in `~/.local/state/takamul/extra-workdirs.json` (logged at startup). Revoke a grant by deleting its line from that file. Raw paths from the browser are never trusted directly — a path is only accepted for a session if it was granted through the picker or lies inside `allowedWorkdirs`.

### One session, every screen

A thread is one living session however you look at it — phone browser, desktop browser, and terminal all attach to the same transcript and update live (server-sent events fan out every message to every surface).

- **Terminal**: `takamul chat` lists sessions and attaches (`takamul chat <thread-id>` goes straight in). Everything you type posts to the thread — `@agent` routing, `stop`, `/cd` all work; `/quit` detaches. Messages sent from any other surface, and the agents' replies, print as they land.
- **Phone**: set `"host": "0.0.0.0"` and a `"token"` (8+ chars) in the `web` config. Startup logs a ready-to-open URL like `http://192.168.x.x:8787/#t=<token>` — open it on a phone on the same Wi-Fi; the token sticks in the browser after the first visit. A non-loopback host without a token refuses to start, and every API request is token-checked. macOS note: the first time, approve the OS prompts (allow incoming connections for node, and Local Network permission) or the phone can't connect — this applies to any local server.
- Pick up anywhere: reply from the phone, watch it stream in the terminal, finish at the desk — same session, same worktree, same agent memory.

### Slack

1. Create the app at https://api.slack.com/apps with **Create New App → From a manifest**, pasting `examples/slack-app-manifest.json` (Socket Mode enabled, mention + message events, minimal scopes).
2. Install it to your workspace. You need the bot token (`xoxb-…`) and an app-level token (`xapp-…`) with `connections:write`.
3. Invite the bot to a channel, map that channel to a project directory in the config, and mention the bot to start a session. Replies inside the thread continue it; DMs to the bot work too.

### Telegram

1. Create a bot with @BotFather and copy the token. For group use, also send `/setprivacy → Disable` so group messages reach the bot.
2. Get your numeric user id (for example from @userinfobot) and put it in the allowlist. The first user is usually also an admin (`adminUserIds`).
3. DM the bot, or mention `@yourbot` in a group. In forum supergroups each topic gets its own independent session.

**Access control.** A user reaches the bot only if they are in `allowedUserIds`,
`adminUserIds`, or have been granted at runtime; everyone else is silently
ignored. Admins manage access without editing the config:

- `takamul telegram pair` — prints a one-time code. The first user to DM that
  code to the bot (within two minutes) becomes an admin. Use this to claim the
  bot when you started with no `adminUserIds`, or to add another admin. Admins
  and grants persist across restarts.
- `/grant <user id>` / `/revoke <user id>` — an admin adds or removes a user
  (send in a DM to the bot). You cannot revoke an admin.
- `/status` — show this thread's sessions and overall activity.
- `/help`, `stop`, `/cd <project>`, `/repo <name>` also work, same as the console.

The Slack and Telegram connectors are Takamul's own additions — the botmux
project this tool takes inspiration from has no Telegram or Slack support (its
platforms are Lark, DingTalk, and WeCom). Our connectors follow the same
design its second platforms use: an outbound long-connection, no public
webhook, a reduced command set, and an admin pairing + grant/revoke flow.

## Configuration

`~/.config/takamul/config.json` (see `examples/config.example.json`):

```json
{
  "agent": {
    "permissionMode": "acceptEdits",
    "maxConcurrentSessions": 3,
    "idleTimeoutMinutes": 60,
    "allowedWorkdirs": ["~/projects"]
  },
  "slack": {
    "botToken": "${SLACK_BOT_TOKEN}",
    "appToken": "${SLACK_APP_TOKEN}",
    "allowedUserIds": ["U0123ABCDEF"],
    "channels": { "C0456GHIJKL": { "cwd": "~/projects/my-app" } }
  }
}
```

- Secrets can be inlined or referenced as `${ENV_VAR}`.
- `allowedUserIds` is fail-closed: an empty list means the bot answers no one, and messages from anyone not on the list are silently ignored.
- Every mapped directory must live inside `allowedWorkdirs`.
- `permissionMode` follows Claude Code's modes. The default `acceptEdits` auto-approves file edits in the mapped directory; `bypassPermissions` additionally requires `"dangerouslyAllowAll": true` and is logged loudly.
- `agent.allowedTools` grants Claude Code permission rules without prompting — headless sessions cannot answer permission prompts, so shell access needs this. `["Bash"]` allows all commands; granular rules like `["Bash(npm test:*)", "Bash(npx vitest:*)"]` are safer. Without it, agents can read and edit files but cannot run your tests or build.

## Agents (teammates)

takamul can host several named agents that behave like separate teammates in one thread. Each agent has its own resumable session per thread, and they run in parallel — one can implement while another reviews:

```json
{
  "agents": {
    "claude":   { "runner": "claude-code" },
    "reviewer": { "runner": "claude-code", "model": "claude-sonnet-5" }
  }
}
```

- Address an agent with a prefix: `reviewer: check the diff` or `@reviewer check the diff`. The web UI also has a picker.
- Unprefixed messages go to the first configured agent — or, in a thread where another agent is already active, to that agent, so natural follow-ups land where you expect.
- Each agent's live message is headed with its bold name.
- `model` overrides the model per agent (cheap fast model for reviews, the big one for implementation).
- `claude: stop` interrupts just that agent; a bare `stop` halts every agent in the thread.
- `runner` selects the CLI behind the agent. `claude-code` is the only built-in runner today; the `AgentRunner` interface in `src/core/types.ts` is the seam where Codex CLI, Gemini CLI, and others plug in.

If you omit the `agents` section entirely you get a single agent named `claude` and no name labels — the simple single-bot experience.

### Agents hand work to each other

Like teammates, agents can pass work along themselves — you don't have to relay. Every session knows how to run

```sh
node "$TAKAMUL_CLI" send "@reviewer please review the uncommitted diff"
```

which posts the note into the thread (attributed to the sending agent) and, when it starts with `@<agent-name>`, triggers that agent's own session there. So a single message like "add the feature, run the tests, then hand the diff to @reviewer" runs the whole build-then-review chain: the builder finishes, hands off in-thread, and the reviewer's independent session picks it up — all visible in the conversation. Without a mention, `send` is just a progress note. Handoffs are rate-limited per thread as a loop backstop, self-mentions don't re-trigger, and `stop` still halts everything. (Requires Bash in `agent.allowedTools`, since the agent invokes the CLI.)

Note: agents share the thread's working directory. Two agents editing the same files simultaneously can collide; give them distinct roles (one writes, one reads/reviews) — or enable worktrees (below) so at least different threads can never collide.

### Orchestration at scale

When the roster grows, three controls keep execution predictable:

- **`description`** on an agent is its capability tag. Every agent sees a roster of its teammates (name, description, model) in its instructions, so delegation targets the right specialist.
- **`maxConcurrent`** on an agent caps how many of its turns run at once across all threads (on top of the global `maxConcurrentSessions`); excess work queues FIFO with a notice.
- **`"orchestrator": true`** on one agent makes it the coordinator: for multi-part tasks it decomposes the work, delegates each piece via mentions, instructs delegates to send results back (which re-triggers it), and posts the combined summary. One message in, a coordinated team run out.
- `agent.maxHandoffsPerHour` (default 20) bounds agent-to-agent relays per thread as a loop backstop.

### Worktrees: parallel work without collisions

Set `"worktrees": true` under `agent` and every thread's work happens in its own git worktree on branch `takamul/<session>` under `agent.worktreeRoot` (default in the state dir). Agents within one thread share that thread's worktree — a reviewer must see the builder's uncommitted diff — while different threads can never trample each other. Review the branch and merge what you like; cleanup is manual for now (`git worktree remove`, `git branch -D`). Two things to know: worktrees check out **committed** state, so files never committed to the repo won't be there; and the daemon's spawned `git` must work in its environment (on a Mac with the Xcode-shim issue, start the daemon with `DEVELOPER_DIR` set).

### Scheduled tasks

```json
"schedules": [
  { "name": "standup", "cron": "0 9 * * 1-5", "agent": "claude",
    "project": "my-app", "prompt": "Summarize yesterday's commits and open TODOs." }
]
```

Each schedule posts its prompt into a stable thread (`sched-<name>`) on the web console, so runs share one resumable session and appear in the Flight Log. Cron strings are validated at startup; `takamul trigger <name>` fires one immediately. Schedules require the web connector.

## In-thread commands

| Message | Effect |
|---|---|
| `stop` or `/stop` | abort every agent's running task in this thread and clear queues |
| `<agent>: stop` | abort only that agent's task in this thread |

Messages sent while a task is running are queued and delivered as one follow-up prompt when it finishes.

## How it works

One process, four parts:

- **Connectors** (`src/connectors/`) speak Slack Socket Mode, Telegram long polling, and a localhost web UI, normalizing everything into one message shape. Adding a platform means implementing a ~250-line `PlatformConnector`.
- **Session manager** (`src/core/`) maps every thread to a Claude Code session: one in-flight turn per thread, a global concurrency cap, idle eviction, and durable thread-to-session ids in `~/.local/state/takamul/` so resume survives restarts.
- **Agent runner** (`src/agent/`) drives Claude Code through `@anthropic-ai/claude-agent-sdk` and reduces its event stream to four event types (session, text, tool, result). Other coding CLIs can be added behind the same `AgentRunner` interface.
- **Renderer** (`src/render/`) turns that stream into chat messages: throttled edits (≥1.5 s apart, respecting platform rate limits), automatic splitting near the 4000/4096-character caps that never cuts a code fence open, Slack mrkdwn and Telegram HTML conversion with a plain-text fallback.

## Limitations

- **Microsoft Teams is not supported yet.** Bot Framework requires a public HTTPS endpoint, which conflicts with the local-first design; a relay-based connector is planned.
- In plain (non-forum) Telegram groups the whole chat shares one session; use forum topics for parallel sessions.
- Interactive permission prompts cannot be answered from chat yet, which is why `acceptEdits` is the default mode; approval buttons are planned.
- Windows is untested; use WSL2.

## Development

```sh
npm install
npm test            # vitest: renderer, session manager, markdown, config
npm run typecheck
npm run build       # tsup -> dist/cli.js
node dist/cli.js run -C /some/dir "prompt"   # hidden debug command, no chat needed
```

## License

MIT
