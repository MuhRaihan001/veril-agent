<div align="center">

<img src="img/veril-v.svg" alt="Veril Logo" width="84" />

# Veril

**Local-first autonomous multi-provider AI agent for your terminal, desktop, and web workspace.**

Runs 100% locally on your machine · Native tool calling · MCP + OAuth 2.0 · Google Calendar & Gmail · Progressive Agent Skills · Live HTML Preview · Morning Briefing

<br />

[![Local-Only](https://img.shields.io/badge/Deployment-Local_Only-2563EB?style=flat-square)](#local-first-notice)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-10B981?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express-5.x-1E293B?style=flat-square&logo=express&logoColor=white)](https://expressjs.com)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-0F172A?style=flat-square&logo=tailwindcss&logoColor=38BDF8)](https://tailwindcss.com)
[![MCP](https://img.shields.io/badge/MCP-STDIO_%7C_HTTP_%7C_SSE-059669?style=flat-square)](https://modelcontextprotocol.io)
[![Claude](https://img.shields.io/badge/Claude-Anthropic-1E293B?style=flat-square&logo=anthropic&logoColor=white)](https://anthropic.com)
[![Gemini](https://img.shields.io/badge/Gemini-Google-1E293B?style=flat-square&logo=googlegemini&logoColor=white)](https://ai.google.dev)
[![OpenAI](https://img.shields.io/badge/OpenAI-GPT-1E293B?style=flat-square&logo=openai&logoColor=white)](https://openai.com)
[![License](https://img.shields.io/badge/License-ISC-334155?style=flat-square)](package.json)

</div>

---

```text
  ▀▀▀      ▀▀▀    Veril CLI 2.0.0
   ▀▀▀    ▀▀▀     gemini / gemini-2.5-flash
    ▀▀▀  ▀▀▀      agent mode  ·  2 MCP  ·  sandbox off
     ▀▀▀▀▀▀       ~/Documents/your-project
      ▀▀▀▀        /help  /skills  /mcp  /cd  /temporary  /menu  /exit
```

---

## Local-First Notice

> [!NOTE]
> **Veril is designed to run 100% locally on your own machine.**
> - There is **no hosted cloud backend, account system, or telemetry server**.
> - The Web Workspace and daemon run strictly on `http://localhost:3000` (not intended to be exposed directly to the public internet without your own auth/reverse proxy).
> - All data — `config.json`, `conversations/*.json`, `data/` (memory, tasks, debug logs), and AES-256-GCM encrypted OAuth tokens (`.han-secret.key`) — stays on your local disk.
> - Outbound network requests go **only** to the LLM providers (Gemini / Claude / OpenAI), MCP servers, webhooks, or OAuth APIs that you explicitly configure.

---

## Quick Start

Requires **Node.js 18+**.

```bash
git clone https://github.com/MuhRaihan001/veril-agent.git veril-agent
cd veril-agent
node src/cli/setup.js
```

`node src/cli/setup.js` (or `npm run setup`) handles first-time onboarding in a single command:
- Installs `node_modules` automatically if missing
- Creates `skills/`, `data/`, and `conversations/`
- Generates or safely updates `config.json` and `.env` (preserving existing keys)
- Initializes the local AES-256-GCM OAuth encryption key (`.han-secret.key`)
- Registers the global `veril` CLI command (`npm link`)

Configure your AI provider and API key from **Settings & Profile -> Configure agent**, then launch Veril from any project folder:

```bash
veril           # Open the interactive CLI menu (attached to your current folder)
veril chat      # Start a chat session directly in the current project directory
veril daemon    # Start the Web Workspace (http://localhost:3000) + autonomous daemon
```

When invoked inside any directory, Veril automatically detects the working directory (`process.cwd()`), tech stack, top-level files, and Git branch so file and shell tools operate directly on that project without extra setup.

---

## Architecture

```mermaid
flowchart LR
  CLI["Veril CLI\n(veril / veril chat)"] --> Loop["ReAct Agent Loop\n(Claude · Gemini · OpenAI)"]
  Web["Web Workspace\n(Tailwind CSS v4)"] --> Loop
  Daemon["Autonomous Daemon\n(Cron · Heartbeat · Watcher · Email)"] --> Loop

  Loop --> Policy["Policy Guardrails\n& Approval Queue"]
  Policy --> Tools["Built-in Tools\n(FS · Shell · Desktop · Web · Projects · SQL)"]
  Policy --> Skills["Agent Skills\n(Auto *.md & /skill)"]
  Policy --> MCP["MCP Manager\n(STDIO · HTTP · SSE · OAuth 2.0)"]

  Daemon --> Notify["Notifier\n(Discord · Telegram · Webhook)"]
  Loop <--> Store["Shared Store\n(conversations/ · memory · config.json)"]
```

---

## Core Capabilities

| Area | Details |
| :--- | :--- |
| **Multi-Provider Tool Calling & Auto-Failover** | Unified ReAct loop supporting **Claude (Anthropic)**, **Gemini (Google)**, and **OpenAI** with native function calling, streaming responses, backup provider API keys, and automatic rate-limit (429/quota) failover that continues unfinished tasks mid-loop. |
| **Auto-Workspace & Mid-Session Switching** | Automatically binds to `process.cwd()` on launch, supports mid-session switching (`switch_workspace` tool, `/cd` in CLI, clickable workspace pill in Web UI), and includes `get_recent_projects` to discover local projects and Git status. |
| **Live HTML Preview (Web UI)** | Automatically attaches clickable HTML artifact cards whenever Veril creates/edits `.html` files and renders them live in a right-side split-view pane (with Preview/Code toggle, Refresh, Open in New Tab, and local asset serving). |
| **MCP Client & OAuth 2.0** | Connects **STDIO**, **Streamable HTTP**, and **SSE** MCP servers. Supports PKCE S256 OAuth 2.0, automatic token refresh, multi-account isolation, AES-256-GCM token storage, and custom URL servers. |
| **Progressive Agent Skills** | Root `skills/*.md` files stay auto-active; directory skills (`skills/<name>/SKILL.md`) activate on demand via `/<name> <prompt>` with live `/` autocomplete, blue slash highlighting, and a `◆ Skill loaded` indicator in both CLI and Web. |
| **Windows Desktop Control** | Native tools to open apps and URLs, inspect/focus/close windows, send keyboard input, and control system volume or media playback. |
| **Background Daemon, Chat Scheduling & Boot Auto-Start** | Schedule one-shot or recurring autonomous tasks directly from chat (e.g. *"at 20:00 run this and save `report.md`"* via `schedule_autonomous_task` / `enqueue_autonomous_task`), run silently in the background (`veril daemon start`) even after closing the terminal, toggle Windows boot auto-start (`veril daemon autostart on\|off` or Web Settings), and inspect live `data/daemon-debug.log` + Web **Daemon Debug Logs**. |
| **Global CLI Hotkey & Auto-Resume** | Press a custom Windows global shortcut (`veril shortcut set Ctrl+Alt+V`) from anywhere to reopen your last CLI chat session & workspace (`veril resume`), and return to the menu anytime via `/menu`. |
| **Google Calendar Integration** | Full Google Calendar API v3 integration via OAuth 2.0 (reuses saved Gmail Google OAuth credentials automatically). Reads primary + secondary calendars for any date or range (`calendar_get_schedule`, `calendar_list_events`), checks free/busy slots (`calendar_check_freebusy`), and creates, updates, or deletes events (`calendar_create_event`, `calendar_update_event`, `calendar_delete_event`). |
| **Per-Project Morning Briefing** | Generates a structured daily summary per project (**What Changed**, **What's Pending**, **Next Steps**) plus today's **Google Calendar** schedule when connected. Available via `veril briefing`, `/briefing`, Web UI (**Projects → Morning Briefing**), chat tool (`morning_briefing`), or automated daily cron (`0 8 * * *`). |
| **Interactive Telegram Bot Bridge** | Two-way chat with Veril directly via Telegram (long-polling, 100% local, owner-only `chatId` guard), in-memory session history while the daemon is active, minimalist inline **`✓ Approve` / `✕ Reject`** buttons for tool approvals, plus `/status`, `/briefing`, `/clear`, and `/<skill>` support. |
| **Real-Time Gmail Triage** | Startup catch-up + 20-second real-time Gmail watcher with zero-token pre-filtering, AI importance classification, threaded reply/send, and Discord/Telegram alerts. |
| **Shared CLI & Web History & Incognito** | Conversations are saved in `conversations/*.json` and stay synced between the terminal CLI and the light-mode Tailwind Web Workspace. Both Web (**Incognito** toggle) and CLI (`/temporary`) support temporary sessions that are never written to JSON. |
| **Web Search & NLP-to-SQL** | Live web search (`web_search`, `web_read_page`) with multi-provider fallback, plus parameterized MySQL query generation (`query_database`). |

---

## CLI Reference

### Global Commands

| Command | Description |
| :--- | :--- |
| `veril` | Open the 5-category CLI menu (`Start conversation`, `Sessions & Daemon`, `Integrations & Skills`, `Settings & Profile`, `Exit`) |
| `veril chat` | Jump directly into an interactive chat session attached to the current directory |
| `veril resume` / `veril chat --resume` | Reopen CLI chat and automatically restore the last active session & workspace |
| `veril briefing [hours]` | Print per-project Morning Briefing (changed, pending, next steps) |
| `veril web` / `veril open` | Auto-start background daemon (if not running) and open `http://localhost:3000` in browser |
| `veril shortcut set [Ctrl+Alt+V]` | Register a custom global Windows hotkey to reopen your last CLI chat session anytime |
| `veril shortcut web set [Ctrl+Alt+W]` | Register a custom global Windows hotkey to auto-start daemon & open Web UI in browser |
| `veril shortcut status\|remove` | Check both global shortcuts or remove the CLI shortcut (`veril shortcut web remove` for Web) |
| `veril daemon` | Start the HTTP server, Web UI (`http://localhost:3000`), scheduler, and watchers in foreground |
| `veril daemon start` | Start Veril silently in the background (keeps running even if you close the terminal; stop via `veril daemon stop` or End Task) |
| `veril daemon stop` | Stop the background Veril daemon |
| `veril daemon status` | Show background daemon PID, Web UI port, and boot auto-start status |
| `veril daemon logs [n]` | Print the latest `n` lines from `data/daemon-debug.log` |
| `veril daemon autostart on\|off` | Enable or disable auto-starting Veril silently when Windows finishes booting |
| `veril notify test` | Send a test notification to all configured channels (Telegram, Discord, Generic Webhook) |
| `veril notify test-approval` | Send a safe test approval card with inline **`✓ Approve` / `✕ Reject`** buttons to Telegram |
| `veril notify send "<message>"` | Send a custom notification message directly from CLI to configured channels |
| `veril --help` / `veril --version` | Display full CLI command reference or Veril Agent version |
| `veril mcp list` | List configured MCP servers and connection status |
| `veril mcp add <name> ...` | Add an MCP server (`--command`, `--args`, `--env`, `--url`, `--transport`) |
| `veril mcp test [name]` | Test connectivity and tool discovery for one or all MCP servers |
| `veril mcp enable\|disable <name>` | Enable or disable an MCP server |
| `veril mcp import <file.json>` | Import Claude Desktop / Cursor / VS Code MCP JSON configuration |
| `veril mcp remove <name>` | Remove a configured MCP server |

### In-Chat Slash Commands

| Command | Action |
| :--- | :--- |
| `/<skill> <prompt>` | Activate a directory skill for a single turn (type `/` for live autocomplete dropdown) |
| `/help` | Show available commands and installed skills |
| `/skills` | List installed skills |
| `/agent` | Toggle Agent Mode (native tool calling + MCP) on or off |
| `/mcp` | Display MCP server status (`/mcp reload` to reconnect) |
| `/tools` | List all registered built-in and MCP tools |
| `/email` | Manually run Gmail triage and notify configured channels |
| `/sandbox` | Toggle command preview before execution |
| `/temporary` | Toggle incognito mode (temporary session — chats aren't saved to JSON) |
| `/cd <path\|project>` | Switch active workspace directory mid-session (also `/workspace`) |
| `/briefing [hours]` | Print per-project Morning Briefing inside chat |
| `/clear` | Start a fresh conversation |
| `/menu` | Return to the interactive main CLI menu (also `/back`) |
| `/exit` | Exit the session |

---

## MCP & OAuth 2.0 Integration

MCP server definitions live in `config.json` via a shared config store (`src/mcp/config-store.js`), keeping the **CLI** and **Web UI** synchronized. Secrets in environment variables and HTTP headers are masked automatically.

```bash
veril mcp add memory --command npx --args "-y @modelcontextprotocol/server-memory"
veril mcp add github --command npx --args "-y @modelcontextprotocol/server-github" --env GITHUB_PERSONAL_ACCESS_TOKEN=ghp_xxx
veril mcp test
```

In the Web UI (`veril daemon` -> `http://localhost:3000`):
- **MCP Servers** — Add, edit, test, enable/disable, or import/export MCP server JSON configs (with presets and custom URL auto-detection).
- **OAuth Integrations** — Connect Gmail, **Google Calendar**, Canva, Figma, Notion, Google Workspace, Slack, Linear, or custom MCP URLs with PKCE S256 OAuth 2.0. Tokens are encrypted with AES-256-GCM using `.han-secret.key` stored separately from `config.json`. Google Calendar automatically inherits saved Gmail Google OAuth Client ID & Secret.

---

## Agent Skills

Skills live in `skills/` and follow two activation rules:

1. **Auto-active skills** (`skills/*.md`) — Loaded automatically across sessions (e.g., `skills/introduction.md`, `skills/nlp.md`).
2. **On-demand directory skills** (`skills/<name>/SKILL.md`) — Triggered per turn via `/<name> <prompt>` in both CLI and Web UI.

```text
skills/
└── anti-ai-slop/
    ├── SKILL.md
    └── references/
        ├── layout-blueprints.md
        ├── slop-antipatterns.md
        ├── typography-and-color.md
        └── pre-ship-audit.md
```

Each directory skill requires YAML frontmatter with `name` (matching the folder name) and `description`:

```yaml
---
name: code-review
description: Reviews source code for bugs, security issues, and maintainability.
version: 1.0.0
tags:
  - code-quality
  - security
---
```

Optional scripts inside `skills/<name>/scripts/` are disabled by default and require explicit opt-in (`allow_scripts: true`) plus policy approval.

---

## Autonomous Daemon & REST API

Running `veril daemon` (or `veril daemon start` for silent background mode) starts the Web Workspace and background runtime on `http://localhost:3000` (configurable via `PORT` in `.env`). You can also schedule one-shot (`runAt` / `delayMinutes`, persisted in `data/scheduled-tasks.json`) or recurring cron tasks directly from **CLI or Web chat** using natural language (`schedule_autonomous_task`, `enqueue_autonomous_task`, `list_autonomous_tasks`, `cancel_autonomous_task`).

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/status` | Active provider, model, workspace, tool count, and daemon status |
| `POST` | `/api/workspace` | Switch active workspace directory mid-session (`{ "target": "..." }`) |
| `POST` | `/api/agent/chat` | Interactive chat with full tool calling, skills, MCP, and `incognito` support |
| `GET` | `/api/preview/resolve` | Resolve an `.html` file for the Web UI split-view Live HTML Preview |
| `GET` / `DELETE` | `/api/daemon/logs` | Read or clear structured daemon debug logs (`data/daemon-debug.log`) |
| `GET` / `POST` | `/api/daemon/background`, `/api/daemon/autostart` | Inspect background daemon status and toggle Windows boot auto-start |
| `GET` | `/api/conversations` | List, load, rename, or delete shared CLI/Web conversations |
| `GET` | `/api/autonomous/status` | Daemon state, schedules, watchers, and task queue |
| `POST` | `/api/autonomous/run` | Enqueue a background autonomous goal (`{ "goal": "..." }`) |
| `GET` | `/api/autonomous/tasks` | Inspect queued, running, and completed autonomous tasks |
| `GET` | `/api/tools` | List all active built-in and MCP tools |
| `GET` / `POST` | `/api/mcp`, `/api/mcp/reload` | Manage and reload MCP server connections |
| `GET` | `/api/oauth/catalog` | OAuth provider catalog, connection state, and custom URLs |
| `GET` / `POST` | `/api/approvals`, `/api/approvals/:id/approve` | Review, approve (and auto-resume), or reject write actions |
| `GET` / `POST` | `/api/memory` | Search, store, or delete persistent long-term memories |
| `GET` / `POST` | `/api/skills` | Inspect, validate, create, import, edit, or toggle skills |
| `GET` / `POST` | `/api/email/config`, `/api/email/triage` | Configure Gmail triage rules and run scans on demand |
| `GET` / `POST` / `DELETE` | `/api/calendar/schedule`, `/api/calendar/events` | Read Google Calendar schedules for any date/range, create or delete events |
| `GET` / `POST` | `/api/briefing/morning`, `/api/briefing/morning/run` | Generate per-project Morning Briefing (+ Google Calendar) and configure daily schedule |
| `POST` | `/api/webhooks/:source` | Trigger autonomous tasks from external webhooks |

---

## Configuration & Security

- **`config.json`** — Created by `node src/cli/setup.js` and git-ignored. Stores active provider/model, API keys, `projectRoots`, `mcpServers`, and `autonomous` policy/notification/triage settings.
- **`.env`** — Optional overrides for `PORT`, `TAVILY_API_KEY`, `BRAVE_SEARCH_API_KEY`, and MySQL (`DATABASE_HOST`, `DATABASE_USER`, `DATABASE_PASSWORD`, `DATABASE_NAME`).
- **Guardrails**:
  - **Risk-tiered execution** (`read`, `write`, `dangerous`) in `src/autonomous/policy.js` with interactive approval queue and automatic post-approval continuation.
  - **Shell blocklist** rejecting destructive commands (`rm -rf`, `format`, `diskpart`, `shutdown`, registry edits).
  - **Protected desktop processes** preventing `desktop_close_app` from terminating critical Windows services or the Veril runtime.
  - **Audit trail** appended to `.agent-audit.log`; local secrets (`config.json`, `.env`, `.han-secret.key`, `data/`, `conversations/`) excluded from Git.

---

## Project Structure

```text
├── api/                    # 24 modular Express.Router() files auto-mounted at /api/<name>
├── config.json             # Single source-of-truth configuration (git-ignored)
├── img/                    # Brand logo SVG & doc assets
├── public/                 # Light-mode Tailwind CSS v4 Web Workspace (index.html, app.js)
├── skills/                 # Auto-active (*.md) and on-demand (*/SKILL.md) skills
├── scripts/                # Automated verification suites
├── server.js               # Thin Express entrypoint calling loadApi(app, 'api') + Daemon
└── src/
    ├── api-loader.js       # Recursive Express router auto-loader (`loadApi`)
    ├── cli/
    │   ├── index.js        # Global `veril` CLI router (--help, daemon, notify, shortcut, briefing, web)
    │   ├── menu.js         # Interactive CLI main menu
    │   ├── mcp-cli.js      # Non-interactive `veril mcp ...` subcommands
    │   ├── setup.js        # One-command auto setup (`setup-veril`)
    │   ├── menus/          # Interactive CLI sub-menus (MCP, skills, config, conversations)
    │   └── ui/             # Terminal rendering, green V header, live / prompt, editor, chat loop
    ├── agents/
    │   ├── agent.js        # Web interactive agent + incognito session handler
    │   ├── loop.js         # Unified ReAct agent loop + auto-failover & grounding guardrails
    │   ├── response.js     # CLI response, session resume & history manager
    │   ├── models/         # Anthropic, Google Gemini, OpenAI adapters
    │   ├── tools/          # Built-in, desktop, project, calendar, email, autonomous, web, skill tools
    │   └── utils/          # Config, failover, conversation, history, instructor, SQL, shell helpers
    ├── autonomous/         # Daemon, background/shortcuts, Telegram bot, Calendar/Gmail clients, scheduler, policy, logger
    ├── mcp/                # MCP manager, config store, OAuth 2.0 core, providers (Gmail, Google Calendar, etc.)
    ├── memory/             # Memory intelligence engine
    ├── projects/           # Project intelligence & per-project Morning Briefing engine
    └── skills/             # Progressive-disclosure Agent Skills engine
```

---

## Testing

```bash
npm test            # Core autonomous agent, tools, policy, memory, and API checks
npm run test:mcp    # MCP STDIO/HTTP/SSE transport and config store tests
npm run test:oauth  # OAuth 2.0 PKCE, encryption, token refresh, and isolation tests
npm run test:email  # Gmail triage pre-filter, AI classification, and notifier tests
npm run test:skills # Agent Skills discovery, validation, path traversal, and tool tests
```

---

## License

ISC
