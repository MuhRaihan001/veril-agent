# HAN Autonomous Agent

Salinan autonomous dari `han-agent` yang dilengkapi dengan:
- **Native Tool Calling** untuk **Claude**, **Gemini**, dan **OpenAI** (`src/agents/models/`)
- **Unified Tool Registry & Built-in Tools** (`src/agents/tools/registry.js`, `builtins.js`)
- **ReAct Agent Loop** (`src/agents/loop.js`)
- **MCP Client Manager** (`src/mcp/manager.js`) — mendukung transport `stdio` dan `Streamable HTTP / SSE`
- **Autonomous Daemon** (`src/autonomous/daemon.js`) — `node-cron` scheduler, standing goals **Heartbeat** (`skills/goals.md`), **File Watcher**, **Webhook Receiver**, dan **Task Queue** (`src/autonomous/task-queue.js`)
- **Persistent Long-Term Memory** (`src/autonomous/memory.js`)
- **Policy Guardrails & Async Human Approval Queue** (`src/autonomous/policy.js`)
- **Multi-Channel Notifier** (`src/autonomous/notifier.js`) — Console, Telegram Bot, Discord Webhook, Generic Webhook

## Menjalankan Daemon Autonomous

```bash
npm run daemon
```

Server berjalan di `http://localhost:3000` (atau `PORT` di `.env`).

## Menghubungkan MCP Server (Web UI & CLI)

Konfigurasi MCP memakai store bersama (`src/mcp/config-store.js`) yang tersimpan di `config.json`, jadi perubahan dari **Web UI** maupun **CLI** langsung tersinkronisasi (secret di `env`/`headers` otomatis disamarkan saat ditampilkan).

### Lewat Web UI (`npm run daemon` → `http://localhost:3000`)
- Panel kiri **MCP SERVERS** menampilkan status live (`ON` / `OFF` / `ERR`) dan jumlah tool; klik badge status untuk toggle, atau klik **＋ KELOLA** untuk membuka modal manajemen MCP (tambah/edit, preset, test koneksi, import/export JSON Claude Desktop/Cursor).
- Tombol **AGENT ● / CHAT** di bar bawah mengatur apakah chat memakai tools & MCP. Aksi berisiko (`write`/`dangerous`) muncul di panel kanan **PENDING APPROVALS** dengan tombol **IZINKAN / TOLAK**.

### Lewat CLI (`npm start` atau `start-han`)
- **Menu Interaktif**: Pilih **🔌 Manage MCP servers** dari menu utama (List, Add + Preset, Edit, Enable/Disable, Test koneksi, Import JSON termasuk auto-detect Claude Desktop, Remove).
- **Perintah Langsung (Non-interaktif)**:
  ```bash
  node src/cli.js mcp list
  node src/cli.js mcp add memory --command npx --args "-y @modelcontextprotocol/server-memory"
  node src/cli.js mcp add github --command npx --args "-y @modelcontextprotocol/server-github" --env GITHUB_PERSONAL_ACCESS_TOKEN=ghp_xxx
  node src/cli.js mcp test
  node src/cli.js mcp enable memory
  node src/cli.js mcp disable memory
  node src/cli.js mcp import path/to/claude_desktop_config.json
  node src/cli.js mcp remove memory
  ```
- Di dalam sesi chat CLI, mode **Agent (tools + MCP)** aktif secara default; gunakan `/agent`, `/mcp`, `/mcp reload`, dan `/tools` kapan saja.

### Format Manual di `config.json`

```json
"mcp-servers": {
  "filesystem": {
    "enabled": true,
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:\\Users\\Raihan\\Documents"]
  }
}
```

## Endpoint API Utama

| Method | Endpoint | Fungsi |
|---|---|---|
| `GET` | `/api/autonomous/status` | Status daemon, MCP server, jadwal, watcher, dan antrian tugas |
| `POST` | `/api/autonomous/run` | Memasukkan goal baru ke antrian otonom (`{ "goal": "..." }`) |
| `GET` | `/api/autonomous/tasks` | Daftar tugas otonom & hasilnya |
| `GET` | `/api/tools` | Semua tool aktif (built-in + MCP) |
| `GET` / `POST` | `/api/mcp`, `/api/mcp/reload` | Status & reload koneksi MCP |
| `GET` | `/api/approvals` | Daftar aksi berisiko (`write`) yang menunggu persetujuan |
| `POST` | `/api/approvals/:id/approve` | Setujui dan langsung eksekusi aksi tertunda |
| `POST` | `/api/approvals/:id/reject` | Tolak aksi tertunda |
| `GET` / `POST` | `/api/memory` | Cari / simpan long-term memory |
| `POST` | `/api/webhooks/:source` | Terima event webhook eksternal dan jalankan secara otonom |
| `POST` | `/api/agent/chat` | Chat interaktif dengan akses penuh ke tool & MCP |
