<a id="readme-top"></a>

<div align="center">
  <a href="https://github.com/MuhRaihan001/veril-agent">
    <img src="img/veril-v.svg" alt="Veril Logo" width="84" height="84">
  </a>

  <h2 align="center">Veril Agent</h2>

  <p align="center">
    A personal AI assistant that runs <b>100% locally on your own computer</b> — accessible from your <b>Terminal</b>, <b>Web Browser</b>, and <b>Telegram</b>.
    <br />
    <br />
    <a href="readme.md">🇮🇩 Bahasa Indonesia</a>
    &middot;
    <strong>🇺🇸 English</strong>
    <br />
    <br />
    <a href="#get-started-in-3-steps">Get Started in 3 Steps</a>
    &middot;
    <a href="#examples-of-what-you-can-ask">Examples</a>
    &middot;
    <a href="#useful-commands">Commands</a>
    &middot;
    <a href="#technical-docs-for-developers">For Developers</a>
  </p>

  [![ISC License][license-shield]][license-url]
  [![Local Only][local-shield]](#private--100-local)
  [![Node.js][Node.js]][Node-url]
</div>

---

## What is Veril?

Think of Veril as an AI assistant like ChatGPT or Claude, except it **lives right on your laptop**:

- **Reads, edits, and creates files** in your workspace — including **PDF, Word, Excel, PowerPoint, and images**.
- **Checks Gmail & Google Calendar**, and sends summaries straight to **Telegram or Discord**.
- **Switch AI models anytime** (Gemini, Claude, OpenAI, or local Ollama) and **stack multiple API keys** — if one key hits a rate limit, Veril automatically rotates to the next key or switches providers without breaking your workflow.
- **Asks permission first** before modifying files or running sensitive commands (with a colored diff preview and one-click **Approve** in Web or **Telegram**).

---

## Get Started in 3 Steps

Make sure you have **Node.js 18+** installed (check with `node -v`).

### 1. Download & run auto-setup
```sh
git clone https://github.com/MuhRaihan001/veril-agent.git
cd veril-agent
node src/cli/setup.js
```
> This automatically installs dependencies, creates required folders, prepares `config.json`, and links the global `veril` command.

### 2. Add your AI API key
Pick whichever way you prefer:
- **From Terminal**:
  ```sh
  veril keys add gemini YOUR_GEMINI_API_KEY
  ```
  *(You can add multiple keys to automatically rotate when rate-limited!)*
- **Or from Web UI**: open `http://localhost:3000/settings` and paste your key under **Gemini / Claude / OpenAI**.

### 3. Start using Veril!
```sh
veril web           # Open the Web Workspace in your browser (easiest for beginners!)
veril chat          # Chat directly from your terminal
veril               # Open the interactive CLI menu
```

---

## Examples of What You Can Ask

No complicated syntax needed — just ask naturally:

| Use Case | Example Prompt |
| :--- | :--- |
| **Coding & Files** | *"Fix the bug in `app.js` and generate a live HTML preview page."* |
| **Read Documents** | *(Upload / drop in Web or Telegram, or mention the file)* *"Summarize `report.xlsx` and `proposal.pdf`."* |
| **Read Screenshots** | *(Paste with `Ctrl+V` in Web or send a photo in Telegram)* *"Why is this error happening?"* |
| **Calendar & Tasks** | *"What's on my Google Calendar tomorrow?"* or *"In 30 minutes, check this project folder."* |
| **Email & Alerts** | *"Check my important unread emails today and send a summary to Telegram."* |
| **Switch Workspace** | *"/cd my-shop-project"* or click the workspace path in the Web top bar. |

---

## Key Features (At a Glance)

- **3 Synced Interfaces**: Use **Web** (`http://localhost:3000`), **Terminal** (`veril chat`), or **Telegram Bot** — Web and CLI sessions stay synchronized automatically.
- **Instant Model Switcher & Stacked API Keys**:
  - Switch models directly from the Web composer pill or `/model` in CLI.
  - Stack multiple keys per provider (`["key1", "key2", ...]`). On `429`/quota limits, Veril rotates to the next token in the same provider first, then automatically fails over to another configured provider.
- **Multimodal Vision & Office Reader**: Paste screenshots (`Ctrl+V`), drag-and-drop, or send via Telegram for **Images, PDF, Word (`.docx`), Excel (`.xlsx`/`.xls`), PowerPoint (`.pptx`), and code/text files**.
- **Approval Diff Preview**: Inspect red/green line diffs before approving `edit_file` or `write_file` actions.
- **Live GFM Streaming, Stop & Copy**: Responses stream live with full Markdown formatting (headings, tables, code blocks), can be stopped mid-turn (**■ Stop** / `Ctrl+C`), and include a one-click **Copy** button in Web & Telegram.
- **Fast Background Daemon**: Run `veril daemon start` to keep Web UI (`<1s` boot) and Telegram Bot running silently even after closing the terminal.

---

## Private & 100% Local

> [!NOTE]
> - **Runs 100% on your own machine** — no cloud backend, no account, and no telemetry.
> - All conversations, memory, and settings stay on your local disk (`config.json`, `conversations/`, `data/`).
> - OAuth tokens (Gmail, Google Calendar, Canva, etc.) are encrypted locally with **AES-256-GCM**.
> - Dangerous shell commands are blocked automatically, and file writes require your approval.

---

## Useful Commands

### Terminal (CLI)
| Command | What it does |
| :--- | :--- |
| `veril web` | Auto-start background daemon & open Web UI in browser |
| `veril chat` | Start interactive chat in the current directory |
| `veril resume` | Resume your last CLI chat session & workspace |
| `veril model` | Interactively switch AI models (Gemini, Claude, OpenAI) |
| `veril keys list` | View stacked API keys & cooldown status |
| `veril keys add gemini <key>` | Add an API key to the provider's pool |
| `veril daemon start` / `stop` / `restart` | Start, stop, or restart the background daemon |
| `veril daemon autostart on` | Auto-start silently on Windows boot |
| `veril shortcut set Ctrl+Alt+V` | Register global Windows hotkey to reopen CLI chat |
| `veril shortcut web set Ctrl+Alt+W` | Register global Windows hotkey to open Web UI |
| `veril notify test` | Test Telegram / Discord notifications |
| `veril --help` | Show all available commands |

### In-Chat Slash Commands (`/`)
Type `/` in the chat box (Web or CLI) for autocomplete:
- `/model` — switch AI model mid-chat
- `/keys` — view or add API keys
- `/cd <folder>` — switch active workspace directory
- `/temporary` — toggle Incognito mode (chats aren't saved)
- `/skills` — list installed skills (run with `/<skill-name> <prompt>`)
- `/briefing` — project Morning Briefing + Google Calendar
- `/clear` — start a fresh conversation

---

## Connecting Telegram & Discord

### 1. Telegram Bot (2-Way Chat, Attachments & Inline Approvals)
With Telegram, you can chat with Veril from your phone, send photos/PDFs/Excel files, and tap **Approve / Reject** right inside Telegram.

**Quick prep (2 minutes):**
1. Create a bot via **[@BotFather](https://t.me/BotFather)** → send `/newbot` → copy your **Bot Token**.
2. Get your personal **Chat ID** via **[@userinfobot](https://t.me/userinfobot)** (send `/start` and copy your numeric `Id`).

**Connect via Web UI:**
1. Open `http://localhost:3000/email` (**Sidebar → Email Automation**).
2. Under **Notifications (Telegram & Discord)**, enter your **Telegram Bot Token** and **Telegram Chat ID**.
3. Click **Save Settings**, then click **Test Notification** to verify delivery.

**Connect via CLI (one-liner or interactive menu):**
- **Direct CLI commands (fastest):**
  ```sh
  veril setup telegram.token 123456:YOUR_BOT_TOKEN
  veril setup telegram.chatId 987654321
  veril daemon restart
  veril notify test            # Send a test message to Telegram
  veril notify test-approval   # Test inline Approve / Reject buttons in Telegram
  ```
- **Or via interactive CLI menu:** run `veril` → **Integrations & Skills → Autonomous, OAuth & Email** to set your Telegram Bot Token & Chat ID.

---

### 2. Discord Webhook (Automated Notifications)
Great for receiving task summaries, important email alerts, and scheduled updates in your Discord server.

**Quick prep:**
- Create a Webhook URL in your Discord channel — follow Discord's official guide here: **[Intro to Webhooks (Discord Support)](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks)** and copy the `https://discord.com/api/webhooks/...` URL.

**Connect via Web UI:**
1. Open `http://localhost:3000/email` (**Sidebar → Email Automation**).
2. Paste your URL into **Discord Webhook URL** → click **Save Settings**.
3. Click **Test Notification** to confirm messages arrive in your Discord channel.

**Connect via CLI (one-liner or interactive menu):**
- **Direct CLI command (fastest):**
  ```sh
  veril setup discord https://discord.com/api/webhooks/ID/TOKEN
  veril notify test
  ```
- **Or via interactive CLI menu:** run `veril` → **Integrations & Skills → Autonomous, OAuth & Email** to set your Discord Webhook URL.
- Check current setup anytime with `veril setup status`.

---

## Technical Docs (For Developers)

Expand the sections below for MCP setup, REST API reference, project layout, and test suites.

<details>
<summary><strong>🔌 MCP Servers & OAuth 2.0</strong></summary>

Veril supports **Model Context Protocol (MCP)** over STDIO, Streamable HTTP, and SSE, plus **OAuth 2.0 (PKCE S256)** for Gmail, Google Calendar, Canva, Figma, Notion, Slack, and Linear.

```sh
veril mcp add memory --command npx --args "-y @modelcontextprotocol/server-memory"
veril mcp list
veril mcp test
```

Or manage them visually at `/mcp` and `/integrations` in the Web UI.

</details>

<details>
<summary><strong>🌐 REST API Reference (24 Modular Routers)</strong></summary>

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/status` | Active provider, model, workspace, tool count, and daemon status |
| `GET` | `/api/config/providers` | Model catalog, masked API key pool status, and cooldown timers |
| `POST` | `/api/config/switch-model` | Instant provider/model switch |
| `POST` | `/api/config/keys` | Manage provider API key arrays (`add`, `remove`, `reorder`, `replace`, `clear`) |
| `POST` | `/api/agent/chat` | Interactive chat with tools, skills, MCP, attachments, and `incognito` |
| `POST` | `/api/agent/chat/stream` | Real-time SSE stream (`text_delta`, `tool_call`, `tool_result`, `step`, `done`) + `AbortController` |
| `GET` / `POST` | `/api/approvals`, `/api/approvals/:id/approve` | Review (with colored diff preview), approve, or reject write actions |
| `GET` / `POST` | `/api/conversations`, `/api/workspace` | Shared CLI/Web conversations & mid-session workspace switching |
| `GET` / `POST` | `/api/autonomous/*`, `/api/webhooks/:source` | Schedules, watchers, task queue, and webhook triggers |
| `GET` / `POST` | `/api/mcp`, `/api/oauth/catalog`, `/api/skills`, `/api/memory` | Manage MCP, OAuth, Agent Skills, and Memory |
| `GET` / `POST` | `/api/email/*`, `/api/calendar/*`, `/api/briefing/*` | Gmail triage, Google Calendar, and Morning Briefing |
| `GET` | `/api/metrics`, `/api/daemon/logs`, `/api/daemon/background` | System/token metrics and daemon debug logs |

</details>

<details>
<summary><strong>📁 Project Structure</strong></summary>

```text
├── api/                    # 24 modular Express.Router() files (/api/<name>)
├── config.json             # Local configuration (API key arrays, model, MCP, etc.)
├── public/                 # Modular multi-page Web Workspace (pages/*.html, css/main.css, js/{core,components,pages,services,utils})
├── skills/                 # Agent Skills (auto *.md & on-demand */SKILL.md)
├── scripts/                # Automated verification suites
├── server.js               # Thin Express entrypoint delegating to src/server/
└── src/
    ├── config/             # Config store, defaults, validation, model catalog & API key pool manager
    ├── server/             # Express app factory, static/API routes, request logger & lifecycle manager
    ├── cli/                # Global `veril` router, interactive menu, setup, terminal chat
    ├── agents/             # ReAct loop, session/, context/, models/ (factory + adapters), tools/{filesystem,system,...}
    ├── autonomous/         # Daemon orchestrator, triggers/*, Telegram bot, background daemon, policy
    ├── mcp/                # MCP manager, transports/{stdio,http,sse}, tool registration, OAuth 2.0
    ├── memory/             # Memory intelligence engine & semantic vector search
    ├── projects/           # Project intelligence & Morning Briefing engine
    └── skills/             # Progressive-disclosure Agent Skills engine
```

</details>

<details>
<summary><strong>🧪 Automated Testing</strong></summary>

```sh
npm test                # Core autonomous agent, tools, policy, memory, and API checks
npm run test:upgrades   # Coding tools, security guards, usage budget, embeddings & compaction
npm run test:mcp        # MCP STDIO/HTTP/SSE transport tests
npm run test:oauth      # OAuth 2.0 PKCE, encryption, and token refresh tests
npm run test:email      # Gmail triage and notification tests
npm run test:skills     # Agent Skills discovery, validation, and security tests
npm run test:lifecycle  # Autonomous task lifecycle and checkpoint recovery tests
npm run test:projects   # Project intelligence and briefing tests
npm run test:memory     # Memory intelligence tests
npm run test:all        # Run all 9 verification suites
```

</details>

---

## Contributing & License

Found a bug or want to suggest a feature? Open an [Issue](https://github.com/MuhRaihan001/veril-agent/issues) or submit a Pull Request.

Built by **Muh Raihan** ([@MuhRaihan001](https://github.com/MuhRaihan001)) · [ISC License](LICENSE).

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- MARKDOWN LINKS & IMAGES -->
[license-shield]: https://img.shields.io/github/license/MuhRaihan001/veril-agent.svg?style=for-the-badge
[license-url]: https://github.com/MuhRaihan001/veril-agent/blob/main/LICENSE
[local-shield]: https://img.shields.io/badge/100%25-Local-2563EB?style=for-the-badge
[Node.js]: https://img.shields.io/badge/Node.js-18%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white
[Node-url]: https://nodejs.org/
