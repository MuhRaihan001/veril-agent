<a id="readme-top"></a>

<!-- PROJECT SHIELDS -->
[![Contributors][contributors-shield]][contributors-url]
[![Forks][forks-shield]][forks-url]
[![Stargazers][stars-shield]][stars-url]
[![Issues][issues-shield]][issues-url]
[![ISC License][license-shield]][license-url]
[![Local Only][local-shield]](#catatan-local-first)



<!-- PROJECT LOGO -->
<br />
<div align="center">
  <a href="https://github.com/MuhRaihan001/veril-agent">
    <img src="img/veril-v.svg" alt="Veril Logo" width="80" height="80">
  </a>

  <h3 align="center">Veril Agent</h3>

  <p align="center">
    Agen AI otonom multi-provider berbasis lokal untuk terminal, desktop, dan web workspace Anda.
    <br />
    <strong>🇮🇩 Bahasa Indonesia</strong>
    &middot;
    <a href="README.en.md">🇺🇸 English</a>
    <br />
    <br />
    <a href="#penggunaan"><strong>Jelajahi dokumentasi »</strong></a>
    <br />
    <br />
    <a href="#memulai">Mulai Cepat</a>
    &middot;
    <a href="https://github.com/MuhRaihan001/veril-agent/issues/new?labels=bug">Laporkan Bug</a>
    &middot;
    <a href="https://github.com/MuhRaihan001/veril-agent/issues/new?labels=enhancement">Ajukan Fitur</a>
  </p>
</div>



<!-- DAFTAR ISI -->
<details>
  <summary>Daftar Isi</summary>
  <ol>
    <li>
      <a href="#tentang-proyek">Tentang Proyek</a>
      <ul>
        <li><a href="#catatan-local-first">Catatan Local-First</a></li>
        <li><a href="#arsitektur">Arsitektur</a></li>
        <li><a href="#teknologi-yang-digunakan">Teknologi yang Digunakan</a></li>
      </ul>
    </li>
    <li>
      <a href="#memulai">Memulai</a>
      <ul>
        <li><a href="#prasyarat">Prasyarat</a></li>
        <li><a href="#instalasi">Instalasi</a></li>
      </ul>
    </li>
    <li>
      <a href="#penggunaan">Penggunaan</a>
      <ul>
        <li><a href="#referensi-cli">Referensi CLI</a></li>
        <li><a href="#perintah-slash-di-dalam-chat">Perintah Slash di Dalam Chat</a></li>
        <li><a href="#integrasi-mcp--oauth-20">Integrasi MCP &amp; OAuth 2.0</a></li>
        <li><a href="#agent-skills">Agent Skills</a></li>
        <li><a href="#autonomous-daemon--rest-api">Autonomous Daemon &amp; REST API</a></li>
        <li><a href="#konfigurasi--keamanan">Konfigurasi &amp; Keamanan</a></li>
        <li><a href="#struktur-proyek">Struktur Proyek</a></li>
        <li><a href="#pengujian">Pengujian</a></li>
      </ul>
    </li>
    <li><a href="#roadmap">Roadmap</a></li>
    <li><a href="#berkontribusi">Berkontribusi</a></li>
    <li><a href="#lisensi">Lisensi</a></li>
    <li><a href="#kontak">Kontak</a></li>
    <li><a href="#referensi--terima-kasih">Referensi &amp; Terima Kasih</a></li>
  </ol>
</details>



<!-- TENTANG PROYEK -->
## Tentang Proyek

```text
  ▀▀▀      ▀▀▀    Veril CLI 2.0.0
   ▀▀▀    ▀▀▀     gemini / gemini-2.5-flash  ·  2 keys
    ▀▀▀  ▀▀▀      agent mode  ·  2 MCP  ·  sandbox off
     ▀▀▀▀▀▀       ~/Documents/proyek-anda
      ▀▀▀▀        /model  /keys  /help  /skills  /mcp  /cd  /menu  /exit
```

**Veril** adalah agen AI otonom *local-first* yang berjalan langsung di komputer Anda melalui tiga antarmuka tersinkronisasi: **CLI terminal interaktif**, **Web Workspace** mode terang (`http://localhost:3000`), dan **Bot Telegram** 2 arah.

Fitur utama:
* **Switch Model Instan, API Key Pool (Array) & Auto-Failover** — Pindah model Gemini, Claude, OpenAI (termasuk endpoint lokal `baseURL` seperti Ollama & LM Studio) dari popover composer di Web atau lewat CLI (`/model`, `veril model`). Tumpuk banyak API key per provider (`["token1", "token2", ...]`) — saat terkena rate limit (`429`/kuota), Veril otomatis pindah ke token berikutnya di provider yang sama, lalu failover ke provider lain jika semua token habis.
* **Tool Coding Presisi, Diff Approval & Live GFM Streaming** — Dilengkapi `edit_file`, `grep_search`, `find_files`, `read_file` (rentang baris & pembaca dokumen), **Diff Preview** berwarna di kartu approval (`edit_file`/`write_file`), streaming teks token-by-token dengan format GitHub-Flavored Markdown real-time (`#`–`######`, tabel, `---`, task list, blok kode), tombol **Salin Jawaban** (Web & Telegram), serta tombol **Stop / Cancel** (`AbortController` di Web & `Ctrl+C` di CLI).
* **Multimodal Vision & Pembaca Dokumen Office (Web, CLI & Telegram)** — Paste screenshot (`Ctrl+V`), drag-and-drop, atau lampirkan gambar, **PDF** (`.pdf`), **Word** (`.docx`), **Excel** (`.xlsx`, `.xls`, `.ods`), **PowerPoint** (`.pptx`), dan file teks/kode di Web UI maupun Telegram Bot; atau baca file/gambar lokal langsung dari disk lewat `read_file` dan `inspect_image` di CLI, Web, dan Telegram.
* **Auto-Workspace & Live HTML Preview** — Terikat otomatis ke `process.cwd()`, mendukung pindah workspace di tengah sesi (`switch_workspace`, `/cd`, top bar Web), dan menampilkan kartu artefak HTML yang bisa dibuka di panel split-view Live Preview.
* **Memori Semantik & Kompresi Konteks LLM** — Pencarian memori hybrid leksikal + vektor (`vectorScorer`) dengan cosine similarity offline dan embedding opsional, ditambah kompresi riwayat percakapan otomatis di background.
* **Background Daemon Cepat (<1 detik), Penjadwalan Chat & Morning Briefing** — HTTP/Web UI langsung aktif dalam `<1s` sementara MCP server menyambung secara asynchronous di background (`veril daemon start [--debug on|off]`), mendukung auto-start saat boot Windows, penjadwalan tugas dari chat, dan Morning Briefing per proyek + Google Calendar.
* **MCP Client, OAuth 2.0, Google Calendar & Gmail** — Mendukung server MCP STDIO, Streamable HTTP, dan SSE dengan OAuth 2.0 PKCE S256 dan penyimpanan token terenkripsi AES-256-GCM, plus baca/tulis Google Calendar dan triage Gmail real-time.
* **Bot Telegram Interaktif & Notifikasi** — Bot lokal long-polling terkunci ke `chatId` pemilik, menerima teks, **foto, dan dokumen** (`PDF`, `DOCX`, `XLSX`, `PPTX`, teks/kode), dilengkapi tombol inline `[ ✓ Approve ] [ ✕ Reject ]` dan `[ 📋 Salin ] [ ↻ ]`, serta tes notifikasi CLI (`veril notify test`, `veril notify test-approval`).
* **Agent Skills Progresif & Mode Incognito** — Skill aktif otomatis (`skills/*.md`) dan skill on-demand `/<skill>` dengan autocomplete, plus sesi Incognito khusus RAM di Web dan CLI (`/temporary`).

### Catatan Local-First

> [!NOTE]
> **Veril dirancang untuk berjalan 100% lokal di mesin Anda sendiri.**
> - **Tidak ada server cloud, sistem akun, atau server telemetri.**
> - Web Workspace dan daemon hanya berjalan di `http://localhost:3000` (tidak dimaksudkan untuk diekspos langsung ke internet publik tanpa autentikasi/reverse proxy Anda sendiri).
> - Semua data — `config.json`, `conversations/*.json`, `data/` (memori, tugas, log debug), dan token OAuth terenkripsi AES-256-GCM (`.han-secret.key`) — tetap berada di disk lokal Anda.
> - Koneksi keluar **hanya** menuju provider LLM (Gemini / Claude / OpenAI), server MCP, webhook, atau API OAuth yang Anda konfigurasi sendiri.

### Arsitektur

```mermaid
flowchart LR
  CLI["Veril CLI\n(veril / veril chat)"] --> Loop["ReAct Agent Loop\n(Claude · Gemini · OpenAI)"]
  Web["Web Workspace\n(Multi-Page ES Modules)"] --> Loop
  TG["Telegram Bot\n(Chat · Lampiran · Approval)"] --> Loop
  Daemon["Autonomous Daemon\n(Triggers · Cron · Watcher · Email)"] --> Loop

  Loop --> Policy["Policy Guardrails\n& Approval Queue"]
  Policy --> Tools["Built-in Tools\n(FS · Vision · Docs · Shell · Web · SQL)"]
  Policy --> Skills["Agent Skills\n(Auto *.md & /skill)"]
  Policy --> MCP["MCP Manager\n(STDIO · HTTP · SSE · OAuth 2.0)"]

  Daemon --> Notify["Notifier\n(Telegram · Discord · Webhook)"]
  Loop <--> Store["Shared Store\n(conversations/ · memory · config.json)"]
```

<p align="right">(<a href="#readme-top">kembali ke atas</a>)</p>



### Teknologi yang Digunakan

* [![Node.js][Node.js]][Node-url]
* [![Express.js][Express.js]][Express-url]
* [![Tailwind CSS][TailwindCSS]][Tailwind-url]
* [![Anthropic Claude][Claude]][Claude-url]
* [![Google Gemini][Gemini]][Gemini-url]
* [![OpenAI][OpenAI]][OpenAI-url]
* [![MCP][MCP]][MCP-url]
* [![MySQL][MySQL]][MySQL-url]

<p align="right">(<a href="#readme-top">kembali ke atas</a>)</p>



<!-- MEMULAI -->
## Memulai

Ikuti langkah berikut untuk memasang dan menjalankan Veril secara lokal di mesin Anda.

### Prasyarat

* **Node.js 18+** dan **npm**
  ```sh
  node -v
  npm -v
  ```

### Instalasi

1. Clone repositori
   ```sh
   git clone https://github.com/MuhRaihan001/veril-agent.git veril-agent
   cd veril-agent
   ```
2. Jalankan auto-setup satu perintah
   ```sh
   node src/cli/setup.js
   ```
   `setup.js` (atau `npm run setup`) otomatis:
   * Memasang seluruh dependency `node_modules` (termasuk package baru setelah `git pull`)
   * Membuat folder `skills/`, `data/`, dan `conversations/`
   * Membuat atau memperbarui `config.json` & `.env` secara aman (menjaga API key yang ada dan otomatis memigrasi format string lama ke array)
   * Menginisialisasi kunci enkripsi OAuth AES-256-GCM (`.han-secret.key`)
   * Mendaftarkan perintah global `veril` (`npm link`)
3. Atur provider AI & API key melalui `veril` → **Settings & Profile → Configure agent**, lewat `veril keys add gemini <api-key>`, atau lewat halaman **Settings** di Web UI.
4. Jalankan Veril dari folder proyek mana saja:
   ```sh
   veril               # Buka menu CLI interaktif
   veril chat          # Mulai chat langsung di direktori saat ini
   veril daemon start  # Jalankan Web Workspace (http://localhost:3000) + daemon di background
   ```

<p align="right">(<a href="#readme-top">kembali ke atas</a>)</p>



<!-- PENGGUNAAN -->
## Penggunaan

### Referensi CLI

| Perintah | Deskripsi |
| :--- | :--- |
| `veril` | Buka menu utama CLI (5 kategori: `Start conversation`, `Sessions & Daemon`, `Integrations & Skills`, `Settings & Profile`, `Exit`) |
| `veril chat` | Langsung mulai sesi chat interaktif di direktori saat ini |
| `veril model [provider] [model]` | Buka pemilih model interaktif atau ganti model langsung (mis. `veril model gemini-3.8-flash`) |
| `veril keys [list\|add\|remove\|clear]` | Kelola tumpukan array API key per provider (mis. `veril keys add gemini tok1 tok2`) |
| `veril resume` / `veril chat --resume` | Buka kembali sesi chat CLI terakhir beserta direktori workspace-nya |
| `veril briefing [jam]` | Tampilkan Morning Briefing per proyek (perubahan, tertunda, langkah berikutnya) |
| `veril web` / `veril open` | Otomatis nyalakan daemon background (jika belum jalan) dan buka `http://localhost:3000` di browser |
| `veril shortcut set [Ctrl+Alt+V]` | Pasang hotkey global Windows untuk membuka kembali sesi chat CLI kapan saja |
| `veril shortcut web set [Ctrl+Alt+W]` | Pasang hotkey global Windows untuk membuka Web Workspace di browser |
| `veril shortcut status\|remove` | Cek status kedua shortcut global atau hapus shortcut |
| `veril daemon [--debug on\|off]` | Jalankan server HTTP, Web UI (`http://localhost:3000`), scheduler, dan watcher di foreground |
| `veril daemon start [--debug on\|off]` | Jalankan Veril diam-diam di background (tetap hidup meski terminal ditutup) |
| `veril daemon stop` / `restart [--debug on\|off]` | Hentikan atau restart background daemon Veril |
| `veril daemon status` | Tampilkan PID daemon, port Web UI, status debug, dan status auto-start boot |
| `veril daemon logs [n]` | Tampilkan `n` baris terakhir dari `data/daemon-debug.log` |
| `veril daemon autostart on\|off` | Aktifkan atau matikan auto-start Veril saat Windows booting |
| `veril notify test` | Kirim notifikasi tes ke semua kanal aktif (Telegram, Discord, Webhook) |
| `veril notify test-approval` | Kirim kartu approval tes dengan tombol inline **`✓ Approve` / `✕ Reject`** ke Telegram |
| `veril notify send "<pesan>"` | Kirim pesan notifikasi langsung dari CLI |
| `veril --help` / `veril --version` | Tampilkan daftar lengkap perintah CLI atau versi Veril |
| `veril mcp list` | Daftar server MCP dan status koneksinya |
| `veril mcp add <nama> ...` | Tambah server MCP (`--command`, `--args`, `--env`, `--url`, `--transport`) |
| `veril mcp test [nama]` | Tes koneksi dan penemuan tool server MCP |
| `veril mcp enable\|disable <nama>` | Aktifkan atau nonaktifkan server MCP |
| `veril mcp import <file.json>` | Impor konfigurasi JSON MCP (Claude Desktop / Cursor / VS Code) |
| `veril mcp remove <nama>` | Hapus server MCP |

### Perintah Slash di Dalam Chat

| Perintah | Aksi |
| :--- | :--- |
| `/<skill> <prompt>` | Aktifkan skill direktori untuk 1 giliran (ketik `/` untuk autocomplete) |
| `/model [provider] [nama]` | Buka pemilih model interaktif di dalam chat atau ganti model langsung |
| `/keys [add\|remove\|reset]` | Lihat status key pool, tambah/hapus token, atau reset cooldown |
| `/help` | Tampilkan daftar perintah dan skill terpasang |
| `/skills` | Daftar skill terpasang |
| `/agent` | Toggle Agent Mode (tool calling + MCP) on/off |
| `/mcp` | Status server MCP (`/mcp reload` untuk reconnect) |
| `/tools` | Daftar semua tool built-in dan MCP |
| `/email` | Jalankan scan & triage Gmail manual |
| `/sandbox` | Toggle preview perintah shell sebelum eksekusi |
| `/temporary` | Toggle mode Incognito (sesi sementara, tidak disimpan ke JSON) |
| `/cd <path\|proyek>` | Pindah direktori workspace di tengah sesi (juga `/workspace`) |
| `/briefing [jam]` | Tampilkan Morning Briefing per proyek di dalam chat |
| `/clear` | Mulai percakapan baru |
| `/menu` | Kembali ke menu utama CLI (juga `/back`) |
| `/exit` | Keluar dari sesi |

### Integrasi MCP & OAuth 2.0

Definisi server MCP disimpan di `config.json` melalui `src/mcp/config-store.js`, tersinkronisasi antara CLI dan Web UI dengan masking secret otomatis.

```sh
veril mcp add memory --command npx --args "-y @modelcontextprotocol/server-memory"
veril mcp add github --command npx --args "-y @modelcontextprotocol/server-github" --env GITHUB_PERSONAL_ACCESS_TOKEN=ghp_xxx
veril mcp test
```

Di Web UI (`veril daemon` → `http://localhost:3000`):
* **MCP Servers (`/mcp`)** — Tambah, edit, tes, aktif/nonaktifkan, atau impor/ekspor JSON MCP.
* **OAuth Integrations (`/integrations`)** — Hubungkan Gmail, **Google Calendar**, Canva, Figma, Notion, Google Workspace, Slack, Linear, atau URL MCP kustom dengan PKCE S256 OAuth 2.0 dan enkripsi AES-256-GCM.

### Agent Skills

1. **Skill aktif otomatis** (`skills/*.md`) — Dimuat otomatis di setiap sesi (mis. `skills/introduction.md`, `skills/nlp.md`).
2. **Skill direktori on-demand** (`skills/<nama>/SKILL.md`) — Dipicu per giliran dengan `/<nama> <prompt>` di CLI maupun Web UI.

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

Seluruh 24 Express router modular di `api/*.js` di-mount otomatis di `/api/<nama>` oleh `src/api-loader.js`.

| Method | Endpoint | Fungsi |
| :--- | :--- | :--- |
| `GET` | `/api/status` | Provider aktif, model, workspace, jumlah tool, dan status daemon |
| `GET` | `/api/config/providers` | Katalog model, status tumpukan API key (masked), dan timer cooldown |
| `POST` | `/api/config/switch-model` | Ganti provider/model instan (`{ "provider": "gemini", "model": "gemini-3.8-flash" }`) |
| `POST` | `/api/config/keys` | Kelola array API key (`action: "add" \| "remove" \| "reorder" \| "replace" \| "clear"`) |
| `POST` | `/api/workspace` | Pindah direktori workspace di tengah sesi (`{ "target": "..." }`) |
| `POST` | `/api/agent/chat` | Chat interaktif dengan tool calling, skill, MCP, lampiran, dan `incognito` |
| `POST` | `/api/agent/chat/stream` | SSE stream real-time (`start`, `text_delta`, `tool_call`, `tool_result`, `step`, `done`) dengan lampiran & `AbortController` |
| `GET` | `/api/metrics`, `/api/metrics/usage` | Statistik CPU/RAM/konteks dan ringkasan token/biaya harian & 7 hari |
| `GET` | `/api/preview/resolve` | Resolusi file `.html` untuk Live HTML Preview split-view |
| `GET` / `DELETE` | `/api/daemon/logs` | Baca atau bersihkan log debug daemon (`data/daemon-debug.log`) |
| `GET` / `POST` | `/api/daemon/background`, `/api/daemon/autostart` | Cek status daemon background dan toggle auto-start Windows |
| `GET` | `/api/conversations` | Daftar, muat, ubah nama, atau hapus percakapan bersama CLI/Web |
| `GET` / `POST` | `/api/autonomous/status`, `/api/autonomous/run`, `/api/autonomous/tasks` | Status daemon, jadwal, watcher, antrekan goal, dan inspeksi tugas |
| `GET` / `POST` | `/api/approvals`, `/api/approvals/:id/approve` | Review (dengan diff preview berwarna untuk `edit_file`/`write_file`), setujui, atau tolak aksi |
| `GET` / `POST` | `/api/tools`, `/api/mcp`, `/api/mcp/reload` | Daftar tool aktif dan kelola koneksi server MCP |
| `GET` | `/api/oauth/catalog` | Katalog provider OAuth, status koneksi, dan URL kustom |
| `GET` / `POST` | `/api/memory`, `/api/skills` | Kelola memori jangka panjang dan Agent Skills |
| `GET` / `POST` | `/api/email/config`, `/api/email/triage` | Atur aturan triage Gmail dan jalankan scan manual |
| `GET` / `POST` / `DELETE` | `/api/calendar/schedule`, `/api/calendar/events` | Baca jadwal Google Calendar, buat atau hapus acara |
| `GET` / `POST` | `/api/briefing/morning`, `/api/briefing/morning/run` | Buat Morning Briefing per proyek (+ Google Calendar) dan atur jadwal harian |
| `POST` | `/api/webhooks/:source` | Picu tugas otonom dari webhook eksternal |

### Konfigurasi & Keamanan

* **`config.json`** — Sumber kebenaran tunggal untuk provider/model aktif, tumpukan array API key (`"gemini-api-key": ["token1", "token2"]`, `"claude-api-key": []`, `"openai-api-key": []`), `openai-base-url` opsional (Ollama / LM Studio / OpenRouter), `projectRoots`, `mcpServers`, dan pengaturan `autonomous` (git-ignored).
* **`.env`** — Override opsional untuk `PORT`, `TAVILY_API_KEY`, `BRAVE_SEARCH_API_KEY`, dan MySQL (`DATABASE_HOST`, `DATABASE_USER`, `DATABASE_PASSWORD`, `DATABASE_NAME`).
* **Guardrails** — Eksekusi bertingkat risiko (`read`, `write`, `dangerous`) di `src/autonomous/policy.js`, blocklist perintah berbahaya CMD & PowerShell, proteksi file sensitif (`.env`, `.han-secret.key`, `config.json`, kunci SSH), batas direktori workspace, batas anggaran token/biaya harian (`data/usage.json`), verifikasi `chatId` pemilik Telegram, dan audit log ke `.agent-audit.log`.

### Struktur Proyek

```text
├── api/                    # 24 Express.Router() modular auto-mounted di /api/<nama>
├── config.json             # Konfigurasi utama lokal (git-ignored)
├── img/                    # Logo SVG (veril-v.svg)
├── public/                 # Web Workspace multi-page modular (pages/*.html, css/main.css, js/{core,components,pages,services,utils})
├── skills/                 # Skill aktif otomatis (*.md) & on-demand (*/SKILL.md)
├── scripts/                # Suite verifikasi otomatis
├── server.js               # Entrypoint tipis Express yang mendelegasikan ke src/server/
└── src/
    ├── api-loader.js       # Auto-loader router Express rekursif (`loadApi`)
    ├── config/             # Config store, defaults, validasi, katalog model & API key pool manager
    ├── server/             # Express app factory, static/API routes, request logger & lifecycle manager
    ├── cli/                # Router global `veril`, menu, mcp-cli, setup, terminal UI
    ├── agents/             # ReAct loop, session/, context/, models/ (model-factory + adapter), tools/{filesystem,system,...}
    ├── autonomous/         # Orchestrator daemon, triggers/*, background/shortcuts, usage tracker, Telegram bot, policy, logger
    ├── mcp/                # MCP manager, transports/{stdio,http,sse}, tool-registration, config store, OAuth 2.0
    ├── memory/             # Mesin memori & semantic vector embeddings
    ├── projects/           # Project intelligence & Morning Briefing engine
    └── skills/             # Mesin Agent Skills progressive disclosure
```

### Pengujian

```sh
npm test                # Uji inti autonomous agent, tools, policy, memori, dan API
npm run test:mcp        # Uji transport MCP STDIO/HTTP/SSE dan config store
npm run test:oauth      # Uji OAuth 2.0 PKCE, enkripsi, refresh token, dan isolasi akun
npm run test:email      # Uji pre-filter triage Gmail, klasifikasi AI, dan notifier
npm run test:skills     # Uji penemuan Agent Skills, validasi, path traversal, dan tool
npm run test:lifecycle  # Uji task lifecycle dan pemulihan checkpoint
npm run test:projects   # Uji project intelligence dan briefing
npm run test:memory     # Uji memory intelligence
npm run test:upgrades   # Uji coding tools, guard keamanan, budget, baseURL, embeddings & compaction
npm run test:all        # Jalankan semua 9 suite verifikasi dengan ringkasan
```

<p align="right">(<a href="#readme-top">kembali ke atas</a>)</p>



<!-- ROADMAP -->
## Roadmap

- [x] Loop ReAct multi-provider (Claude, Gemini, OpenAI) dengan rotasi API key array & failover otomatis
- [x] CLI & Web Workspace modular multi-page dengan Mode Incognito (`/temporary`)
- [x] Pindah workspace di tengah sesi & Live HTML Preview split-view
- [x] Diff Preview di kartu approval, tombol Stop/Cancel (`AbortController`), & Live GFM Streaming
- [x] Multimodal Vision & pembaca dokumen PDF, Word, Excel, PowerPoint di Web, CLI, dan Telegram
- [x] MCP Client (STDIO / HTTP / SSE) + PKCE S256 OAuth 2.0
- [x] Integrasi Google Calendar & triage Gmail real-time
- [x] Background daemon cepat (`<1s`), auto-start boot Windows & global hotkeys
- [x] Bot Telegram 2 arah dengan lampiran file/foto, tombol `✓ Approve` / `✕ Reject`, & `📋 Salin`
- [ ] Dukungan auto-start & global shortcut untuk macOS dan Linux
- [ ] Orkestrasi workflow paralel multi-agent dari Web UI

Lihat [open issues](https://github.com/MuhRaihan001/veril-agent/issues) untuk daftar lengkap usulan fitur dan masalah yang diketahui.

<p align="right">(<a href="#readme-top">kembali ke atas</a>)</p>



<!-- BERKONTRIBUSI -->
## Berkontribusi

Kontribusi sangat diapresiasi untuk membuat Veril semakin baik!

1. Fork repositori ini
2. Buat branch fitur (`git checkout -b feature/FiturKeren`)
3. Commit perubahan Anda (`git commit -m 'feat: tambah FiturKeren'`)
4. Push ke branch (`git push origin feature/FiturKeren`)
5. Buka Pull Request


<!-- LISENSI -->
## Lisensi

Didistribusikan di bawah Lisensi ISC. Lihat [LICENSE](LICENSE) untuk informasi lebih lanjut.

<p align="right">(<a href="#readme-top">kembali ke atas</a>)</p>



<!-- KONTAK -->
## Kontak

Muh Raihan — [@MuhRaihan001](https://github.com/MuhRaihan001)

Tautan Proyek: [https://github.com/MuhRaihan001/veril-agent](https://github.com/MuhRaihan001/veril-agent)

<p align="right">(<a href="#readme-top">kembali ke atas</a>)</p>



<!-- REFERENSI -->
## Referensi & Terima Kasih

* [Model Context Protocol (MCP)](https://modelcontextprotocol.io)
* [Anthropic SDK](https://github.com/anthropics/anthropic-sdk-typescript)
* [Google GenAI SDK](https://github.com/googleapis/js-genai)
* [OpenAI Node SDK](https://github.com/openai/openai-node)
* [Express.js](https://expressjs.com)
* [Tailwind CSS](https://tailwindcss.com)

<p align="right">(<a href="#readme-top">kembali ke atas</a>)</p>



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
