<a id="readme-top"></a>

<div align="center">
  <a href="https://github.com/MuhRaihan001/veril-agent">
    <img src="img/veril-v.svg" alt="Veril Logo" width="84" height="84">
  </a>

  <h2 align="center">Veril Agent</h2>

  <p align="center">
    Asisten AI pribadi yang jalan <b>100% di komputer kamu sendiri</b> — bisa dipakai lewat <b>Terminal</b>, <b>Web</b>, dan <b>Telegram</b>.
    <br />
    <br />
    <strong>🇮🇩 Bahasa Indonesia</strong>
    &middot;
    <a href="README.en.md">🇺🇸 English</a>
    <br />
    <br />
    <a href="#mulai-dalam-3-langkah">Mulai dalam 3 Langkah</a>
    &middot;
    <a href="#contoh-hal-yang-bisa-kamu-suruh">Contoh Penggunaan</a>
    &middot;
    <a href="#perintah-penting">Daftar Perintah</a>
    &middot;
    <a href="#dokumentasi-teknis-untuk-developer">Untuk Developer</a>
  </p>

  [![ISC License][license-shield]][license-url]
  [![Local Only][local-shield]](#kenapa-aman--lokal)
  [![Node.js][Node.js]][Node-url]
</div>

---

## Apa itu Veril?

Bayangkan punya asisten AI seperti ChatGPT/Claude, tapi **langsung tinggal di laptop kamu**:

- Bisa **baca, edit, dan buat file** di folder kerja kamu (termasuk **PDF, Word, Excel, PowerPoint, dan gambar**).
- Bisa **cek Gmail & Google Calendar**, lalu kirim ringkasan ke **Telegram atau Discord**.
- Bisa **ganti-ganti model AI** (Gemini, Claude, OpenAI, atau Ollama lokal) dan **numpuk banyak API Key** — kalau 1 key kena limit, otomatis pindah ke key berikutnya tanpa error!
- Tetap **minta izin dulu** sebelum mengubah file atau menjalankan perintah penting (kamu tinggal klik **Approve** di Web atau langsung di **Telegram**).

---

## Mulai dalam 3 Langkah

Pastikan komputer kamu sudah terpasang **Node.js 18+** (cek dengan `node -v` di terminal).

### 1. Download & jalankan setup otomatis
```sh
git clone https://github.com/MuhRaihan001/veril-agent.git
cd veril-agent
node src/cli/setup.js
```
> Script ini otomatis menginstal semua kebutuhan, membuat folder yang diperlukan, dan mendaftarkan perintah `veril` agar bisa dipanggil dari folder mana saja.

### 2. Masukkan API Key AI kamu
Pilih cara paling nyaman buat kamu:
- **Lewat Terminal**:
  ```sh
  veril keys add gemini AIzaSy_TOKEN_KAMU
  ```
  *(Bisa tambah banyak key sekaligus supaya otomatis ganti kalau limit!)*
- **Atau lewat Web**: buka `http://localhost:3000/settings` lalu tempel API key di tab **Gemini / Claude / OpenAI**.

### 3. Mulai pakai Veril!
```sh
veril web           # Buka tampilan Web di browser (paling mudah untuk pemula!)
veril chat          # Chat langsung dari terminal
veril               # Buka menu utama interaktif
```

---

## Contoh Hal yang Bisa Kamu Suruh

Kamu tidak perlu hafal perintah rumit — cukup ketik biasa dalam bahasa Indonesia atau Inggris:

| Kebutuhan | Contoh Chat ke Veril |
| :--- | :--- |
| **Coding & File** | *"Tolong perbaiki bug di `app.js` lalu buatkan halaman preview HTML-nya."* |
| **Baca Dokumen** | *(Upload / paste di Web atau Telegram, atau sebut nama filenya)* *"Ringkas isi `laporan.xlsx` dan `proposal.pdf` ini."* |
| **Baca Gambar / Error** | *(Paste screenshot pakai `Ctrl+V` di Web atau kirim foto di Telegram)* *"Kenapa error ini muncul?"* |
| **Jadwal & Reminder** | *"Besok aku ada jadwal apa di Google Calendar?"* atau *"30 menit lagi tolong cek folder project ini."* |
| **Email & Notifikasi** | *"Cek email masuk yang penting hari ini dan kirim ringkasannya ke Telegram."* |
| **Pindah Folder Kerja** | *"/cd proyek-toko"* atau klik nama folder di bagian atas Web UI. |

---

## Fitur Utama (Versi Ringkas)

- **3 Cara Pakai yang Nyambung**: Chat di **Web** (`http://localhost:3000`), **Terminal** (`veril chat`), atau **Telegram Bot** — riwayat percakapan Web & CLI otomatis sinkron.
- **Switch Model & Tumpuk API Key**:
  - Ganti model langsung dari tombol model di bawah kotak chat Web atau ketik `/model` di terminal.
  - Simpan banyak API key dalam satu daftar (`["key1", "key2", ...]`). Jika 1 key kena limit, otomatis rotasi ke key berikutnya; jika semua key habis, otomatis pindah ke provider lain (mis. Gemini → Claude/OpenAI).
- **Baca File & Gambar (Multimodal)**: Paste screenshot (`Ctrl+V`), drag-and-drop, atau kirim lewat Telegram untuk **Gambar, PDF, Word (`.docx`), Excel (`.xlsx`/`.xls`), PowerPoint (`.pptx`), dan file kode**.
- **Preview Perubahan Kode (Diff)**: Sebelum Veril mengubah file, kamu bisa melihat baris yang dihapus (merah) dan ditambah (hijau), lalu klik **Approve & Run** atau **Reject**.
- **Live Streaming & Tombol Stop / Salin**: Jawaban muncul langsung dengan format rapi (heading, tabel, blok kode), bisa dihentikan kapan saja (**■ Stop** / `Ctrl+C`), dan ada tombol **Salin** di Web maupun Telegram.
- **Jalan di Background & Startup**: Jalankan `veril daemon start` agar Web & Bot Telegram tetap aktif meski terminal ditutup.

---

## Kenapa Aman & Lokal?

> [!NOTE]
> - **100% jalan di komputer kamu sendiri** — tidak ada akun, tidak ada cloud server pihak ketiga, dan tidak ada pelacakan.
> - Semua chat, memori, dan konfigurasi tersimpan lokal di folder project (`config.json`, `conversations/`, `data/`).
> - Token login OAuth (Gmail, Google Calendar, Canva, dll.) dienkripsi lokal dengan **AES-256-GCM**.
> - Perintah berbahaya diblokir otomatis, dan aksi ubah/hapus file selalu meminta persetujuan kamu dulu.

---

## Perintah Penting

### Di Terminal (CLI)
| Perintah | Kegunaan |
| :--- | :--- |
| `veril web` | Menyalakan server otomatis & membuka Web UI di browser |
| `veril chat` | Mulai chat di terminal pada folder saat ini |
| `veril resume` | Melanjutkan sesi chat terminal terakhir |
| `veril model` | Pilih / ganti model AI (Gemini, Claude, OpenAI) |
| `veril keys list` | Lihat daftar tumpukan API key & statusnya |
| `veril keys add gemini <key>` | Tambah API key baru ke daftar |
| `veril daemon start` / `stop` / `restart` | Nyalakan, matikan, atau restart layanan background |
| `veril daemon autostart on` | Otomatis nyala saat Windows hidup |
| `veril shortcut set Ctrl+Alt+V` | Pasang tombol pintas buka chat CLI kapan saja |
| `veril shortcut web set Ctrl+Alt+W` | Pasang tombol pintas buka Web UI kapan saja |
| `veril notify test` | Tes kirim notifikasi ke Telegram / Discord |
| `veril --help` | Lihat semua perintah yang tersedia |

### Di Dalam Chat (`/slash`)
Ketik `/` di kotak chat (Web atau CLI) untuk melihat bantuan otomatis:
- `/model` — ganti model AI di tengah obrolan
- `/keys` — cek atau tambah API key
- `/cd <folder>` — pindah folder proyek aktif
- `/temporary` — mode Incognito (chat tidak disimpan)
- `/skills` — lihat daftar skill yang bisa dipanggil dengan `/<nama-skill>`
- `/briefing` — ringkasan pagi kondisi proyek & jadwal
- `/clear` — mulai obrolan baru

---

## Menghubungkan ke Telegram & Discord

### 1. Telegram Bot (Chat 2 Arah, Lampiran & Tombol Approve)
Dengan Telegram, kamu bisa chat ke Veril dari HP, kirim foto/PDF/Excel, dan klik tombol **Approve / Reject** langsung dari chat.

**Persiapan cepat (2 menit):**
1. Buat bot di Telegram lewat **[@BotFather](https://t.me/BotFather)** → kirim `/newbot` → salin **Bot Token**.
2. Dapatkan **Chat ID** kamu lewat **[@userinfobot](https://t.me/userinfobot)** (kirim `/start`, salin angka `Id`).

**Cara menghubungkan via Web UI:**
1. Buka `http://localhost:3000/email` (atau menu **Sidebar → Email Automation**).
2. Di bagian **Notifications (Telegram & Discord)**, isi **Telegram Bot Token** dan **Telegram Chat ID**.
3. Klik **Save Settings**, lalu klik **Test Notification** untuk memastikan pesan masuk ke Telegram.

**Cara menghubungkan via CLI (langsung atau lewat menu):**
- **Langsung via perintah CLI (paling cepat):**
  ```sh
  veril setup telegram.token 123456:ABC_TOKEN_BOT_KAMU
  veril setup telegram.chatId 987654321
  veril daemon restart
  veril notify test            # Tes kirim pesan biasa ke Telegram
  veril notify test-approval   # Tes tombol inline Approve / Reject di Telegram
  ```
- **Atau lewat menu interaktif CLI:** jalankan `veril` → pilih **Integrations & Skills → Autonomous, OAuth & Email**, lalu isi Telegram Bot Token & Chat ID.

---

### 2. Discord Webhook (Notifikasi Otomatis)
Cocok untuk menerima ringkasan tugas, peringatan email penting, dan notifikasi jadwal di server Discord kamu.

**Persiapan cepat:**
- Buat URL Webhook di channel Discord kamu — ikuti panduan resmi Discord di sini: **[Intro to Webhooks (Discord Support)](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks)** lalu salin link `https://discord.com/api/webhooks/...`.

**Cara menghubungkan via Web UI:**
1. Buka `http://localhost:3000/email` (**Sidebar → Email Automation**).
2. Tempel link di kolom **Discord Webhook URL** → klik **Save Settings**.
3. Klik **Test Notification** untuk mengecek pesan masuk ke channel Discord.

**Cara menghubungkan via CLI (langsung atau lewat menu):**
- **Langsung via perintah CLI (paling cepat):**
  ```sh
  veril setup discord https://discord.com/api/webhooks/ID/TOKEN
  veril notify test
  ```
- **Atau lewat menu interaktif CLI:** jalankan `veril` → pilih **Integrations & Skills → Autonomous, OAuth & Email**, lalu masukkan Discord Webhook URL.
- Cek status pengaturan kapan saja dengan `veril setup status`.

---

## Dokumentasi Teknis (Untuk Developer)

Klik bagian di bawah ini jika kamu ingin melihat detail teknis, endpoint API, struktur folder, atau pengujian otomatis.

<details>
<summary><strong>🔌 MCP Servers & OAuth 2.0</strong></summary>

Veril mendukung server **Model Context Protocol (MCP)** via STDIO, HTTP, dan SSE, plus login **OAuth 2.0 (PKCE S256)** untuk Gmail, Google Calendar, Canva, Figma, Notion, Slack, dan Linear.

```sh
veril mcp add memory --command npx --args "-y @modelcontextprotocol/server-memory"
veril mcp list
veril mcp test
```

Atau kelola langsung lewat Web UI di halaman **MCP Servers** (`/mcp`) dan **OAuth Integrations** (`/integrations`).

</details>

<details>
<summary><strong>🌐 Daftar REST API (24 Router Modular)</strong></summary>

| Method | Endpoint | Fungsi |
| :--- | :--- | :--- |
| `GET` | `/api/status` | Provider aktif, model, workspace, jumlah tool, dan status daemon |
| `GET` | `/api/config/providers` | Katalog model, status tumpukan API key (masked), dan timer cooldown |
| `POST` | `/api/config/switch-model` | Ganti provider/model instan |
| `POST` | `/api/config/keys` | Kelola array API key (`add`, `remove`, `reorder`, `replace`, `clear`) |
| `POST` | `/api/agent/chat` | Chat dengan tool calling, skill, MCP, lampiran, dan `incognito` |
| `POST` | `/api/agent/chat/stream` | SSE stream real-time (`text_delta`, `tool_call`, `tool_result`, `step`, `done`) + `AbortController` |
| `GET` / `POST` | `/api/approvals`, `/api/approvals/:id/approve` | Review (dengan diff preview), setujui, atau tolak aksi |
| `GET` / `POST` | `/api/conversations`, `/api/workspace` | Kelola percakapan bersama CLI/Web & pindah workspace |
| `GET` / `POST` | `/api/autonomous/*`, `/api/webhooks/:source` | Jadwal, watcher, antrean tugas, dan pemicu webhook |
| `GET` / `POST` | `/api/mcp`, `/api/oauth/catalog`, `/api/skills`, `/api/memory` | Kelola MCP, OAuth, Agent Skills, dan Memori |
| `GET` / `POST` | `/api/email/*`, `/api/calendar/*`, `/api/briefing/*` | Otomasi Gmail, Google Calendar, dan Morning Briefing |
| `GET` | `/api/metrics`, `/api/daemon/logs`, `/api/daemon/background` | Metrik sistem/token dan log debug daemon |

</details>

<details>
<summary><strong>📁 Struktur Folder Proyek</strong></summary>

```text
├── api/                    # 24 router REST API modular (/api/<nama>)
├── config.json             # Pengaturan utama lokal (API key array, model, MCP, dll.)
├── public/                 # Web Workspace multi-page (pages/*.html, css/main.css, js/{core,components,pages,services,utils})
├── skills/                 # Agent Skills (aktif otomatis *.md & on-demand */SKILL.md)
├── scripts/                # Suite pengujian otomatis
├── server.js               # Entrypoint server Express
└── src/
    ├── config/             # Penyimpanan config, defaults, validasi, katalog model & key manager
    ├── server/             # Express app, routing halaman & API, logger, lifecycle shutdown
    ├── cli/                # Perintah global `veril`, menu interaktif, setup, chat terminal
    ├── agents/             # ReAct loop, session/, context/, models/ (adapter + factory), tools/{filesystem,system,...}
    ├── autonomous/         # Orchestrator daemon, triggers/*, Telegram bot, background daemon, policy
    ├── mcp/                # MCP manager, transports/{stdio,http,sse}, tool registration, OAuth 2.0
    ├── memory/             # Mesin memori & pencarian semantik
    ├── projects/           # Analisis proyek & Morning Briefing
    └── skills/             # Mesin Agent Skills
```

</details>

<details>
<summary><strong>🧪 Pengujian Otomatis (Testing)</strong></summary>

```sh
npm test                # Uji inti autonomous agent, tools, policy, memori, dan API
npm run test:upgrades   # Uji coding tools, guard keamanan, budget, embeddings & compaction
npm run test:mcp        # Uji transport MCP STDIO/HTTP/SSE
npm run test:oauth      # Uji OAuth 2.0 PKCE, enkripsi, dan refresh token
npm run test:email      # Uji triage Gmail & notifikasi
npm run test:skills     # Uji Agent Skills & keamanan path
npm run test:lifecycle  # Uji task lifecycle & pemulihan checkpoint
npm run test:projects   # Uji project intelligence & briefing
npm run test:memory     # Uji memory intelligence
npm run test:all        # Jalankan semua 9 suite sekaligus
```

</details>

---

## Berkontribusi & Lisensi

Ingin ikut mengembangkan Veril atau melaporkan bug? Silakan buka [Issues](https://github.com/MuhRaihan001/veril-agent/issues) atau kirim Pull Request.

Dibuat oleh **Muh Raihan** ([@MuhRaihan001](https://github.com/MuhRaihan001)) · Lisensi [ISC](LICENSE).

<p align="right">(<a href="#readme-top">kembali ke atas</a>)</p>

<!-- MARKDOWN LINKS & IMAGES -->
[license-shield]: https://img.shields.io/github/license/MuhRaihan001/veril-agent.svg?style=for-the-badge
[license-url]: https://github.com/MuhRaihan001/veril-agent/blob/main/LICENSE
[local-shield]: https://img.shields.io/badge/100%25-Lokal-2563EB?style=for-the-badge
[Node.js]: https://img.shields.io/badge/Node.js-18%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white
[Node-url]: https://nodejs.org/
