# Veril

Autonomous multi-provider AI agent for terminal and web workspaces. Built on Node.js with native tool calling, Model Context Protocol (MCP) + OAuth 2.0, progressive Agent Skills, Windows desktop control, real-time Gmail triage, and policy-guarded background execution.

---

## Quick Start

Requires **Node.js 18+**.

```bash
git clone https://github.com/MuhRaihan001/veril-agent.git
cd veril
node src/setup.js
```

`node src/setup.js` handles first-time onboarding in a single step:
- Installs `node_modules` if missing
- Creates `skills/`, `data/`, and `conversations/`
- Generates or updates `config.json` and `.env` (preserving existing keys)
- Initializes the local AES-256-GCM OAuth encryption key (`.han-secret.key`)
- Registers the global `veril` CLI command (`npm link`)

Once setup completes, configure your AI provider and API key from **Settings & Profile -> Configure agent**, then run Veril from any directory:

```bash
veril           # Open the CLI menu (attached to your current folder)
veril daemon    # Start the Web Workspace (http://localhost:3000) + autonomous daemon
```

When launched inside any project folder, Veril automatically detects the working directory, tech stack, top-level files, and Git branch so relative file and shell tools operate directly on that project.

---

## Core Capabilities

| Area | Details |
| :--- | :--- |
| **Multi-Provider Tool Calling** | Unified ReAct loop supporting **Claude (Anthropic)**, **Gemini (Google)**, and **OpenAI** with native function calling and streaming output. |
| **Workspace & Project Awareness** | Auto-detects `process.cwd()` on launch and provides `get_recent_projects` to discover recently edited local projects, latest modified files, and Git state. |
| **MCP Client & OAuth 2.0** | Connects **STDIO**, **Streamable HTTP**, and **SSE** MCP servers. Includes PKCE S256 OAuth 2.0, automatic token refresh, multi-account isolation, encrypted token storage, and custom URL servers. |
| **Agent Skills** | Progressive-disclosure skills in `skills/`. Root `*.md` files load automatically; directory skills (`skills/<name>/SKILL.md`) activate on demand via `/<name> <prompt>`. |
| **Desktop & App Control** | Windows-native tools to open apps/URLs, list/focus/close windows, send keyboard input, and control system volume or media playback. |
| **Autonomous Daemon** | Background task queue, `node-cron` scheduler, standing goals (`skills/goals.md`), file watchers, webhook receiver, persistent memory, and off-session activity awareness. |
| **Email Triage & Notifications** | Real-time Gmail watcher + startup catch-up with zero-token pre-filtering, AI importance triage, threaded reply/send, and Discord, Telegram, or custom webhook alerts. |
| **Shared CLI & Web History** | Conversations are stored in `conversations/*.json` and shared seamlessly between the CLI and the light-mode Tailwind Web Workspace. |
| **Web Search & NLP-to-SQL** | Live web search (`web_search`, `web_read_page`) and parameterized MySQL query generation (`query_database`). |

---

## CLI Reference

### Commands

| Command | Description |
| :--- | :--- |
| `veril` | Open the interactive CLI menu (5 categories: Chat, Sessions & Daemon, Integrations & Skills, Settings & Profile, Exit) |
| `veril chat` | Start an interactive conversation directly in the current working directory |
| `veril daemon` | Start the HTTP server, Web UI (`http://localhost:3000`), scheduler, and watchers |
| `veril mcp list` | List configured MCP servers and their status |
| `veril mcp add <name> ...` | Add an MCP server (`--command`, `--args`, `--env`, `--url`, `--transport`) |
| `veril mcp test [name]` | Test connectivity and tool discovery for one or all MCP servers |
| `veril mcp enable\|disable <name>` | Toggle an MCP server |
| `veril mcp import <file.json>` | Import Claude Desktop / Cursor / VS Code MCP JSON configuration |
| `veril mcp remove <name>` | Remove a configured MCP server |

### In-Chat Slash Commands

| Command | Action |
| :--- | :--- |
| `/<skill> <prompt>` | Activate a directory skill for a single turn (type `/` to list available skills) |
| `/help` | Show available commands and installed skills |
| `/skills` | List installed skills |
| `/agent` | Toggle Agent Mode (native tool calling + MCP) on or off |
| `/mcp` | Display MCP server status (`/mcp reload` to reconnect) |
| `/tools` | List all registered built-in and MCP tools |
| `/email` | Manually run Gmail triage and notify configured channels |
| `/sandbox` | Toggle command preview before execution |
| `/clear` | Start a fresh conversation |
| `/exit` | Exit the session |

---

## MCP & OAuth 2.0 Integration

MCP server definitions live in `config.json` via a shared config store (`src/mcp/config-store.js`), keeping the **CLI** and **Web UI** synchronized. Secrets in environment variables and HTTP headers are masked in both interfaces.

### CLI Example

```bash
veril mcp add memory --command npx --args "-y @modelcontextprotocol/server-memory"
veril mcp add github --command npx --args "-y @modelcontextprotocol/server-github" --env GITHUB_PERSONAL_ACCESS_TOKEN=ghp_xxx
veril mcp test
```

### Web UI Management

Start the daemon with `veril daemon` and open `http://localhost:3000`:
- **MCP Servers** — Add, edit, test, enable/disable, or import/export MCP server JSON configs (supports presets and custom URL auto-detection).
- **OAuth Integrations** — Connect providers (Gmail, Canva, Figma, Notion, Google Workspace, Slack, Linear, or custom MCP URLs) using PKCE S256 OAuth 2.0. Tokens are encrypted with AES-256-GCM using `.han-secret.key` stored separately from `config.json`.

---

## Agent Skills

Skills live in the `skills/` directory and follow two activation rules:

1. **Auto-active skills** (`skills/*.md`) — Always available across sessions (e.g., `skills/introduction.md`, `skills/nlp.md`).
2. **On-demand directory skills** (`skills/<name>/SKILL.md`) — Triggered explicitly per turn with `/<name> <prompt>` in both CLI and Web UI (with `/` autocomplete).

Example directory structure:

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

Running `veril daemon` (or `npm run daemon`) starts the Web Workspace and background runtime on `http://localhost:3000` (configurable via `PORT` in `.env`).

### Core Endpoints

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/status` | Active provider, model, tool count, and daemon status |
| `POST` | `/api/agent/chat` | Interactive chat with full tool calling, skills, and MCP |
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
| `POST` | `/api/webhooks/:source` | Trigger autonomous tasks from external webhooks |

---

## Configuration & Security

### `config.json`

Created automatically by `node src/setup.js` and git-ignored by default. Holds active provider/model settings, API keys, `projectRoots` (default: `~/Documents`), `mcpServers`, and `autonomous` policy/notification/triage configuration.

### `.env`

Optional environment variables:

```env
PORT=3000

# Optional web search providers (falls back to Gemini Google Search / News RSS)
TAVILY_API_KEY=
BRAVE_SEARCH_API_KEY=

# Optional MySQL credentials for NLP-to-SQL
DATABASE_HOST=
DATABASE_USER=
DATABASE_PASSWORD=
DATABASE_NAME=
```

### Guardrails

- **Risk-tiered execution** — Tools declare `read`, `write`, or `dangerous` risk levels (`src/autonomous/policy.js`). Write actions in autonomous mode or web approval mode pause and queue for explicit approval before running.
- **Shell safety blocklist** — Destructive system commands (`rm -rf`, `format`, `diskpart`, `shutdown`, registry edits, etc.) are rejected automatically.
- **Protected desktop processes** — `desktop_close_app` refuses to terminate critical Windows system processes or the Veril runtime.
- **Audit trail** — Tool executions and approval decisions are appended to `.agent-audit.log`.
- **Credential isolation** — `config.json`, `.env`, `.han-secret.key`, `data/`, and `conversations/` are excluded from Git.

---

## Project Structure

```text
├── public/                 # Light-mode Tailwind CSS v4 Web Workspace
├── skills/                 # Auto-active (*.md) and on-demand (*/SKILL.md) skills
├── scripts/                # Automated verification suites
├── server.js               # Express API server + Autonomous Daemon entrypoint
└── src/
    ├── cli.js              # Global `veril` CLI router
    ├── index.js            # Interactive CLI main menu
    ├── setup.js            # One-command auto setup
    ├── UI/                 # Terminal rendering, menus, chat loop, theme
    ├── agents/
    │   ├── loop.js         # Unified ReAct agent loop
    │   ├── models/         # Anthropic, Google Gemini, OpenAI adapters
    │   └── tools/          # Built-in, desktop, project, email, web, skill tools
    ├── autonomous/         # Daemon, task queue, policy, memory, notifier, email triage
    ├── mcp/                # MCP manager, config store, OAuth 2.0 core, providers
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
