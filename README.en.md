<a id="readme-top"></a>

<!-- PROJECT SHIELDS -->
[![Contributors][contributors-shield]][contributors-url]
[![Forks][forks-shield]][forks-url]
[![Stargazers][stars-shield]][stars-url]
[![Issues][issues-shield]][issues-url]
[![ISC License][license-shield]][license-url]
[![Local Only][local-shield]](#local-first-notice)



<!-- PROJECT LOGO -->
<br />
<div align="center">
  <a href="https://github.com/MuhRaihan001/veril-agent">
    <img src="img/veril-v.svg" alt="Veril Logo" width="80" height="80">
  </a>

  <h3 align="center">Veril Agent</h3>

  <p align="center">
    Local-first autonomous multi-provider AI agent for your terminal, desktop, and web workspace.
    <br />
    <a href="readme.md">🇮🇩 Bahasa Indonesia</a>
    &middot;
    <strong>🇺🇸 English</strong>
    <br />
    <br />
    <a href="#usage"><strong>Explore the docs »</strong></a>
    <br />
    <br />
    <a href="#getting-started">Quick Start</a>
    &middot;
    <a href="https://github.com/MuhRaihan001/veril-agent/issues/new?labels=bug">Report Bug</a>
    &middot;
    <a href="https://github.com/MuhRaihan001/veril-agent/issues/new?labels=enhancement">Request Feature</a>
  </p>
</div>



<!-- TABLE OF CONTENTS -->
<details>
  <summary>Table of Contents</summary>
  <ol>
    <li>
      <a href="#about-the-project">About The Project</a>
      <ul>
        <li><a href="#local-first-notice">Local-First Notice</a></li>
        <li><a href="#architecture">Architecture</a></li>
        <li><a href="#built-with">Built With</a></li>
      </ul>
    </li>
    <li>
      <a href="#getting-started">Getting Started</a>
      <ul>
        <li><a href="#prerequisites">Prerequisites</a></li>
        <li><a href="#installation">Installation</a></li>
      </ul>
    </li>
    <li>
      <a href="#usage">Usage</a>
      <ul>
        <li><a href="#cli-reference">CLI Reference</a></li>
        <li><a href="#in-chat-slash-commands">In-Chat Slash Commands</a></li>
        <li><a href="#mcp--oauth-20-integration">MCP &amp; OAuth 2.0 Integration</a></li>
        <li><a href="#agent-skills">Agent Skills</a></li>
        <li><a href="#autonomous-daemon--rest-api">Autonomous Daemon &amp; REST API</a></li>
        <li><a href="#configuration--security">Configuration &amp; Security</a></li>
        <li><a href="#project-structure">Project Structure</a></li>
        <li><a href="#testing">Testing</a></li>
      </ul>
    </li>
    <li><a href="#roadmap">Roadmap</a></li>
    <li><a href="#contributing">Contributing</a></li>
    <li><a href="#license">License</a></li>
    <li><a href="#contact">Contact</a></li>
    <li><a href="#acknowledgments">Acknowledgments</a></li>
  </ol>
</details>



<!-- ABOUT THE PROJECT -->
## About The Project

```text
  ▀▀▀      ▀▀▀    Veril CLI 2.0.0
   ▀▀▀    ▀▀▀     gemini / gemini-2.5-flash  ·  2 keys
    ▀▀▀  ▀▀▀      agent mode  ·  2 MCP  ·  sandbox off
     ▀▀▀▀▀▀       ~/Documents/your-project
      ▀▀▀▀        /model  /keys  /help  /skills  /mcp  /cd  /menu  /exit
```

**Veril** is a local-first autonomous AI agent that runs directly on your machine across three synchronized surfaces: an interactive **terminal CLI**, a light-mode **Web Workspace** (`http://localhost:3000`), and a two-way **Telegram Bot** bridge.

Key capabilities:
* **Instant Model Switcher, Stacked API Key Pools & Auto-Failover** — Switch between Gemini, Claude, OpenAI (or custom/local `baseURL` models like Ollama & LM Studio) from the floating Web composer popover or CLI (`/model`, `veril model`). Stack multiple API keys per provider (`["token1", "token2", ...]`) — on rate limit (`429`/quota), Veril automatically rotates to the next token in the same provider first, then fails over to another configured provider once all tokens are exhausted.
* **Precision Coding Tools, Diff Approvals & Live GFM Streaming** — Includes `edit_file` (targeted search-and-replace), `grep_search`, `find_files`, line-range & document-aware `read_file`, colored **Diff Preview** inside `edit_file`/`write_file` approval cards, real-time token-by-token SSE streaming with live GitHub-Flavored Markdown formatting (headings `#`–`######`, tables, `---`, task lists, code blocks), and instant **Stop / Cancel** (`AbortController` in Web UI and `Ctrl+C` in CLI chat).
* **Multimodal Vision & Office Document Reader (Web, CLI & Telegram)** — Paste screenshots (`Ctrl+V`), drag-and-drop, or attach images, **PDF** (`.pdf`), **Word** (`.docx`), **Excel** (`.xlsx`, `.xls`, `.ods`), **PowerPoint** (`.pptx`), and text/code files in Web UI or Telegram Bot; or read local files/images directly from disk via `read_file` and `inspect_image` in CLI, Web, and Telegram across Gemini, Claude, and OpenAI.
* **Auto-Workspace & Live HTML Preview** — Binds to `process.cwd()`, supports mid-session switching (`switch_workspace`, `/cd`, Web top bar), and attaches clickable HTML artifact cards with a right-side split-view live preview in the Web UI.
* **Semantic Memory & LLM Context Compaction** — Hybrid lexical + vector (`vectorScorer`) memory retrieval with offline n-gram cosine similarity and optional neural embeddings, paired with background LLM-powered history compaction for long sessions.
* **Fast Non-Blocking Background Daemon, Chat Scheduling & Morning Briefing** — Starts HTTP/Web UI in `<1s` while MCP servers connect asynchronously in the background (`veril daemon start [--debug on|off]`), supports Windows boot auto-start, one-shot or recurring chat scheduling, and per-project Morning Briefings enriched with Google Calendar.
* **MCP Client, OAuth 2.0, Google Calendar & Gmail** — Connects STDIO, Streamable HTTP, and SSE MCP servers with PKCE S256 OAuth 2.0 and AES-256-GCM token storage. Includes multi-calendar Google Calendar read/write and real-time Gmail triage.
* **Interactive Telegram Bot & Notifications** — Local long-polling bot locked to your owner `chatId`, accepts text, **photos, and document attachments** (`PDF`, `DOCX`, `XLSX`, `PPTX`, text/code), maintains in-memory session history while active, minimalist `[ ✓ Approve ] [ ✕ Reject ]` inline buttons, and CLI notification tests (`veril notify test`, `veril notify test-approval`).
* **Progressive Agent Skills & Incognito Mode** — Auto-active root skills (`skills/*.md`) and on-demand `/<skill>` prompts with live autocomplete, plus RAM-only Incognito sessions in Web and CLI (`/temporary`).

### Local-First Notice

> [!NOTE]
> **Veril is designed to run 100% locally on your own machine.**
> - There is **no hosted cloud backend, account system, or telemetry server**.
> - The Web Workspace and daemon run strictly on `http://localhost:3000` (not intended to be exposed directly to the public internet without your own auth/reverse proxy).
> - All data — `config.json`, `conversations/*.json`, `data/` (memory, tasks, debug logs), and AES-256-GCM encrypted OAuth tokens (`.han-secret.key`) — stays on your local disk.
> - Outbound network requests go **only** to the LLM providers (Gemini / Claude / OpenAI), MCP servers, webhooks, or OAuth APIs that you explicitly configure.

### Architecture

```mermaid
flowchart LR
  CLI["Veril CLI\n(veril / veril chat)"] --> Loop["ReAct Agent Loop\n(Claude · Gemini · OpenAI)"]
  Web["Web Workspace\n(Tailwind CSS v4)"] --> Loop
  TG["Telegram Bot\n(Chat · Inline Approval)"] --> Loop
  Daemon["Autonomous Daemon\n(Cron · Watcher · Email · Calendar)"] --> Loop

  Loop --> Policy["Policy Guardrails\n& Approval Queue"]
  Policy --> Tools["Built-in Tools\n(FS · Shell · Desktop · Web · Projects · SQL)"]
  Policy --> Skills["Agent Skills\n(Auto *.md & /skill)"]
  Policy --> MCP["MCP Manager\n(STDIO · HTTP · SSE · OAuth 2.0)"]

  Daemon --> Notify["Notifier\n(Telegram · Discord · Webhook)"]
  Loop <--> Store["Shared Store\n(conversations/ · memory · config.json)"]
```

<p align="right">(<a href="#readme-top">back to top</a>)</p>



### Built With

* [![Node.js][Node.js]][Node-url]
* [![Express.js][Express.js]][Express-url]
* [![Tailwind CSS][TailwindCSS]][Tailwind-url]
* [![Anthropic Claude][Claude]][Claude-url]
* [![Google Gemini][Gemini]][Gemini-url]
* [![OpenAI][OpenAI]][OpenAI-url]
* [![MCP][MCP]][MCP-url]
* [![MySQL][MySQL]][MySQL-url]

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<!-- GETTING STARTED -->
## Getting Started

Follow these steps to set up and run Veril locally on your machine.

### Prerequisites

* **Node.js 18+** and **npm**
  ```sh
  node -v
  npm -v
  ```

### Installation

1. Clone the repo
   ```sh
   git clone https://github.com/MuhRaihan001/veril-agent.git veril-agent
   cd veril-agent
   ```
2. Run the one-command auto setup
   ```sh
   node src/cli/setup.js
   ```
   `setup.js` (or `npm run setup`) automatically:
   * Installs `node_modules` if missing
   * Creates `skills/`, `data/`, and `conversations/`
   * Generates or safely updates `config.json` and `.env` (preserving existing keys)
   * Initializes the local AES-256-GCM OAuth encryption key (`.han-secret.key`)
   * Registers the global `veril` CLI command (`npm link`)
3. Configure your AI provider and API key via `veril` → **Settings & Profile → Configure agent** (or edit `config.json` directly).
4. Launch Veril from any project directory:
   ```sh
   veril               # Open interactive CLI menu
   veril chat          # Start chat directly in the current directory
   veril daemon start  # Start Web Workspace (http://localhost:3000) + daemon in background
   ```

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<!-- USAGE EXAMPLES -->
## Usage

### CLI Reference

| Command | Description |
| :--- | :--- |
| `veril` | Open the 5-category CLI menu (`Start conversation`, `Sessions & Daemon`, `Integrations & Skills`, `Settings & Profile`, `Exit`) |
| `veril chat` | Jump directly into an interactive chat session attached to the current directory |
| `veril model [provider] [model]` | Open interactive model switcher (or switch directly, e.g. `veril model gemini-2.5-pro`) |
| `veril keys [list\|add\|remove\|clear]` | Manage stacked API key arrays per provider (e.g. `veril keys add gemini tok1 tok2`) |
| `veril resume` / `veril chat --resume` | Reopen CLI chat and automatically restore the last active session & workspace |
| `veril briefing [hours]` | Print per-project Morning Briefing (changed, pending, next steps) |
| `veril web` / `veril open` | Auto-start background daemon (if not running) and open `http://localhost:3000` in browser |
| `veril shortcut set [Ctrl+Alt+V]` | Register a custom global Windows hotkey to reopen your last CLI chat session anytime |
| `veril shortcut web set [Ctrl+Alt+W]` | Register a custom global Windows hotkey to auto-start daemon & open Web UI in browser |
| `veril shortcut status\|remove` | Check both global shortcuts or remove the CLI shortcut (`veril shortcut web remove` for Web) |
| `veril daemon [--debug on\|off]` | Start the HTTP server, Web UI (`http://localhost:3000`), scheduler, and watchers in foreground (default `--debug on`) |
| `veril daemon start [--debug on\|off]` | Start Veril silently in the background (keeps running even if you close the terminal; stop via `veril daemon stop` or End Task) |
| `veril daemon stop` / `restart [--debug on\|off]` | Stop or restart the background Veril daemon |
| `veril daemon status` | Show background daemon PID, Web UI port, debug log state, and boot auto-start status |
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
| `/model [provider] [name]` | Open interactive model switcher inside chat, or switch directly to a model |
| `/keys [add\|remove\|reset]` | View API key pool status, add/remove stacked tokens, or clear cooldowns |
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

### MCP & OAuth 2.0 Integration

MCP server definitions live in `config.json` via `src/mcp/config-store.js`, keeping the CLI and Web UI synchronized with automatic secret masking.

```sh
veril mcp add memory --command npx --args "-y @modelcontextprotocol/server-memory"
veril mcp add github --command npx --args "-y @modelcontextprotocol/server-github" --env GITHUB_PERSONAL_ACCESS_TOKEN=ghp_xxx
veril mcp test
```

In the Web UI (`veril daemon` → `http://localhost:3000`):
* **MCP Servers** — Add, edit, test, enable/disable, or import/export MCP JSON configs.
* **OAuth Integrations** — Connect Gmail, **Google Calendar** (inherits saved Gmail Google OAuth Client ID & Secret automatically), Canva, Figma, Notion, Google Workspace, Slack, Linear, or custom MCP URLs with PKCE S256 OAuth 2.0 and AES-256-GCM encryption.

### Agent Skills

1. **Auto-active skills** (`skills/*.md`) — Loaded automatically across sessions (e.g., `skills/introduction.md`, `skills/nlp.md`).
2. **On-demand directory skills** (`skills/<name>/SKILL.md`) — Triggered per turn via `/<name> <prompt>` in both CLI and Web UI with blue slash highlighting and a `◆ Skill loaded` indicator.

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

### Autonomous Daemon & REST API

All 24 modular Express routers in `api/*.js` are auto-mounted at `/api/<name>` by `src/api-loader.js` (`loadApi(app, 'api')`).

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/status` | Active provider, model, workspace, tool count, and daemon status |
| `GET` | `/api/config/providers` | Model catalog, stacked API key pool status (masked), and cooldown timers |
| `POST` | `/api/config/switch-model` | Instant provider/model switch (`{ "provider": "gemini", "model": "gemini-2.5-pro" }`) |
| `POST` | `/api/config/keys` | Manage provider API key arrays (`action: "add" \| "remove" \| "reorder" \| "replace" \| "clear"`) |
| `POST` | `/api/workspace` | Switch active workspace directory mid-session (`{ "target": "..." }`) |
| `POST` | `/api/agent/chat` | Interactive chat with full tool calling, skills, MCP, and `incognito` support |
| `POST` | `/api/agent/chat/stream` | Real-time SSE stream (`start`, `text_delta`, `tool_call`, `tool_result`, `step`, `done`) with multimodal attachments & `AbortController` stop support |
| `GET` | `/api/metrics`, `/api/metrics/usage` | Cross-platform CPU/RAM/context stats and daily/7-day token & cost usage summary |
| `GET` | `/api/preview/resolve` | Resolve an `.html` file for the Web UI split-view Live HTML Preview |
| `GET` / `DELETE` | `/api/daemon/logs` | Read or clear structured daemon debug logs (`data/daemon-debug.log`) |
| `GET` / `POST` | `/api/daemon/background`, `/api/daemon/autostart` | Inspect background daemon status and toggle Windows boot auto-start |
| `GET` | `/api/conversations` | List, load, rename, or delete shared CLI/Web conversations |
| `GET` / `POST` | `/api/autonomous/status`, `/api/autonomous/run`, `/api/autonomous/tasks` | Daemon state, schedules, watchers, enqueue goals, and inspect tasks |
| `GET` / `POST` | `/api/approvals`, `/api/approvals/:id/approve` | Review (with colored `edit_file`/`write_file` diff preview), approve (and auto-resume), or reject write actions |
| `GET` / `POST` | `/api/tools`, `/api/mcp`, `/api/mcp/reload` | List active tools and manage MCP server connections |
| `GET` | `/api/oauth/catalog` | OAuth provider catalog, connection state, and custom URLs |
| `GET` / `POST` | `/api/memory`, `/api/skills` | Manage persistent long-term memories and Agent Skills |
| `GET` / `POST` | `/api/email/config`, `/api/email/triage` | Configure Gmail triage rules and run scans on demand |
| `GET` / `POST` / `DELETE` | `/api/calendar/schedule`, `/api/calendar/events` | Read Google Calendar schedules for any date/range, create or delete events |
| `GET` / `POST` | `/api/briefing/morning`, `/api/briefing/morning/run` | Generate per-project Morning Briefing (+ Google Calendar) and configure daily schedule |
| `POST` | `/api/webhooks/:source` | Trigger autonomous tasks from external webhooks |

### Configuration & Security

* **`config.json`** — Single source of truth for active provider/model, stacked API key arrays (`"gemini-api-key": ["token1", "token2"]`, `"claude-api-key": []`, `"openai-api-key": []`), optional `openai-base-url` (Ollama / LM Studio / OpenRouter), `projectRoots`, `mcpServers`, and `autonomous` policy/budget/notification/triage settings (git-ignored).
* **`.env`** — Optional overrides for `PORT`, `TAVILY_API_KEY`, `BRAVE_SEARCH_API_KEY`, and MySQL (`DATABASE_HOST`, `DATABASE_USER`, `DATABASE_PASSWORD`, `DATABASE_NAME`).
* **Guardrails** — Risk-tiered execution (`read`, `write`, `dangerous`) in `src/autonomous/policy.js`, CMD & PowerShell destructive shell blocklist, protected sensitive file guards (`.env`, `.han-secret.key`, `config.json`, SSH keys), autonomous workspace boundary checks, daily token/cost budget limits (`data/usage.json`), protected Windows process guard for `desktop_close_app`, path traversal checks on preview routes, owner-only Telegram `chatId` verification, and audit logging to `.agent-audit.log`.

### Project Structure

```text
├── api/                    # 24 modular Express.Router() files auto-mounted at /api/<name>
├── config.json             # Single source-of-truth configuration (git-ignored)
├── img/                    # Brand logo SVG (veril-v.svg)
├── public/                 # Modular multi-page Web Workspace (pages/*.html, css/main.css, js/{core,components,pages,services,utils})
├── skills/                 # Auto-active (*.md) and on-demand (*/SKILL.md) skills
├── scripts/                # Automated verification suites
├── server.js               # Thin Express entrypoint delegating to src/server/
└── src/
    ├── api-loader.js       # Recursive Express router auto-loader (`loadApi`)
    ├── config/             # Config store, defaults, validation, model catalog & API key pool manager
    ├── server/             # Express app factory, static/API routes, request logger & lifecycle manager
    ├── cli/                # Global `veril` router, menu, mcp-cli, setup, terminal UI
    ├── agents/             # ReAct loop, session/, context/, models/ (model-factory + adapters), tools/{filesystem,system,...}
    ├── autonomous/         # Daemon orchestrator, triggers/*, background/shortcuts, usage tracker, Telegram bot, policy, logger
    ├── mcp/                # MCP manager, transports/{stdio,http,sse}, tool-registration, config store, OAuth 2.0
    ├── memory/             # Memory intelligence engine & semantic vector embeddings
    ├── projects/           # Project intelligence & per-project Morning Briefing engine
    └── skills/             # Progressive-disclosure Agent Skills engine
```

### Testing

```sh
npm test                # Core autonomous agent, tools, policy, memory, and API checks
npm run test:mcp        # MCP STDIO/HTTP/SSE transport and config store tests
npm run test:oauth      # OAuth 2.0 PKCE, encryption, token refresh, and isolation tests
npm run test:email      # Gmail triage pre-filter, AI classification, and notifier tests
npm run test:skills     # Agent Skills discovery, validation, path traversal, and tool tests
npm run test:lifecycle  # Autonomous task lifecycle and checkpoint recovery tests
npm run test:projects   # Project intelligence and briefing tests
npm run test:memory     # Memory intelligence tests
npm run test:upgrades   # Coding tools, security guards, usage budget, baseURL, embeddings & compaction tests
npm run test:all        # Run all 9 verification suites with a consolidated summary
```

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<!-- ROADMAP -->
## Roadmap

- [x] Multi-provider ReAct loop (Claude, Gemini, OpenAI) with automatic rate-limit failover
- [x] Synchronized CLI & Web Workspace with Incognito mode (`/temporary`)
- [x] Mid-session workspace switching & split-view Live HTML Preview
- [x] MCP Client (STDIO / HTTP / SSE) + PKCE S256 OAuth 2.0
- [x] Google Calendar integration & Real-time Gmail triage
- [x] Background daemon (`veril daemon start --debug on|off`), boot auto-start & global Windows hotkeys
- [x] Interactive Telegram Bot bridge with inline `✓ Approve` / `✕ Reject` buttons
- [x] Per-project Morning Briefing & chat-driven autonomous task scheduling
- [ ] macOS & Linux boot auto-start and global shortcut support
- [ ] Multi-agent parallel workflow orchestration from Web UI

See the [open issues](https://github.com/MuhRaihan001/veril-agent/issues) for a full list of proposed features (and known issues).

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<!-- CONTRIBUTING -->
## Contributing

Contributions are what make the open source community such an amazing place to learn, inspire, and create. Any contributions you make are **greatly appreciated**.

If you have a suggestion that would make this better, please fork the repo and create a pull request. You can also simply open an issue with the tag `enhancement`.
Don't forget to give the project a star! Thanks again!

1. Fork the Project
2. Create your Feature Branch (`git checkout -b feature/AmazingFeature`)
3. Commit your Changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the Branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request


<!-- LICENSE -->
## License

Distributed under the ISC License. See [LICENSE](LICENSE) for more information.

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<!-- CONTACT -->
## Contact

Muh Raihan — [@MuhRaihan001](https://github.com/MuhRaihan001)

Project Link: [https://github.com/MuhRaihan001/veril-agent](https://github.com/MuhRaihan001/veril-agent)

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<!-- ACKNOWLEDGMENTS -->
## Acknowledgments

* [Model Context Protocol (MCP)](https://modelcontextprotocol.io)
* [Anthropic SDK](https://github.com/anthropics/anthropic-sdk-typescript)
* [Google GenAI SDK](https://github.com/googleapis/js-genai)
* [OpenAI Node SDK](https://github.com/openai/openai-node)
* [Express.js](https://expressjs.com)
* [Tailwind CSS](https://tailwindcss.com)

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<!-- MARKDOWN LINKS & IMAGES -->
[contributors-shield]: https://img.shields.io/github/contributors/MuhRaihan001/veril-agent.svg?style=for-the-badge
[contributors-url]: https://github.com/MuhRaihan001/veril-agent/graphs/contributors
[forks-shield]: https://img.shields.io/github/forks/MuhRaihan001/veril-agent.svg?style=for-the-badge
[forks-url]: https://github.com/MuhRaihan001/veril-agent/network/members
[stars-shield]: https://img.shields.io/github/stars/MuhRaihan001/veril-agent.svg?style=for-the-badge
[stars-url]: https://github.com/MuhRaihan001/veril-agent/stargazers
[issues-shield]: https://img.shields.io/github/issues/MuhRaihan001/veril-agent.svg?style=for-the-badge
[issues-url]: https://github.com/MuhRaihan001/veril-agent/issues
[license-shield]: https://img.shields.io/github/license/MuhRaihan001/veril-agent.svg?style=for-the-badge
[license-url]: https://github.com/MuhRaihan001/veril-agent/blob/main/LICENSE
[local-shield]: https://img.shields.io/badge/Deployment-Local_Only-2563EB?style=for-the-badge
[Node.js]: https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white
[Node-url]: https://nodejs.org/
[Express.js]: https://img.shields.io/badge/Express.js-000000?style=for-the-badge&logo=express&logoColor=white
[Express-url]: https://expressjs.com/
[TailwindCSS]: https://img.shields.io/badge/Tailwind_CSS-0F172A?style=for-the-badge&logo=tailwindcss&logoColor=38BDF8
[Tailwind-url]: https://tailwindcss.com/
[Claude]: https://img.shields.io/badge/Claude-1E293B?style=for-the-badge&logo=anthropic&logoColor=white
[Claude-url]: https://anthropic.com/
[Gemini]: https://img.shields.io/badge/Gemini-1E293B?style=for-the-badge&logo=googlegemini&logoColor=white
[Gemini-url]: https://ai.google.dev/
[OpenAI]: https://img.shields.io/badge/OpenAI-1E293B?style=for-the-badge&logo=openai&logoColor=white
[OpenAI-url]: https://openai.com/
[MCP]: https://img.shields.io/badge/MCP-059669?style=for-the-badge&logo=modelcontextprotocol&logoColor=white
[MCP-url]: https://modelcontextprotocol.io/
[MySQL]: https://img.shields.io/badge/MySQL-4479A1?style=for-the-badge&logo=mysql&logoColor=white
[MySQL-url]: https://www.mysql.com/
