'use strict';

/**
 * Interactive CLI Configuration Center for HAN Autonomous:
 *  - OAuth 2.0 Integrations (Gmail, Canva, Figma, Notion, Google Workspace, Slack, Linear)
 *  - Email Filter & Auto-Triage (Gmail -> AI Filter -> Telegram / Discord)
 *  - Notification Channels (Telegram Bot, Discord Webhook, Generic Webhook + Live Test)
 *  - Autonomous Policy, Heartbeat & Cron Schedules
 *
 * Shares the exact same config.json & encrypted OAuth store as the Web UI.
 */
const readline = require('readline');
const { exec } = require('child_process');
const chalk = require('chalk');
const ora = require('ora');

const { showSelect } = require('../ui/select');
const { loadConfig, saveConfig } = require('../../agents/utils/config');
const { listProviders, getProvider, oauthManager } = require('../../mcp/providers');
const { startTemporaryCallbackServer } = require('../../mcp/oauth/callback-server');
const { store, notifyDaemon } = require('../../mcp/cli-helpers');
const { runEmailTriage, getEmailTriageConfig, getTriageHistory } = require('../../autonomous/email-triage');
const { notify } = require('../../autonomous/notifier');

const dim = s => chalk.dim(s);
const bold = s => chalk.bold(s);
const W = () => Math.min((process.stdout.columns || 100) - 4, 80);

function boxHeader(title, subtitle) {
    const { printScreenHeader } = require('../ui/theme');
    printScreenHeader(title.replace(/^[^\w\s]+\s*/, ''), subtitle);
}

function ask(rl, question, def = '', { mask = false } = {}) {
    return new Promise(resolve => {
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        const suffix = def ? dim(` (${mask ? '•••• tersimpan' : def})`) : '';
        process.stdout.write(chalk.cyan('❯ ') + chalk.white(question) + suffix + ' ');

        if (mask && process.stdin.isTTY) {
            process.stdin.setRawMode(true);
            process.stdin.resume();
            let buf = '';
            function onKey(b) {
                const ch = b.toString();
                if (ch === '\r' || ch === '\n') {
                    process.stdin.setRawMode(false);
                    process.stdin.removeListener('data', onKey);
                    process.stdout.write('\n');
                    const v = buf.trim();
                    resolve(v === '' ? def : v);
                } else if (ch === '\x03') {
                    process.stdin.setRawMode(false);
                    process.stdin.removeListener('data', onKey);
                    process.stdout.write('\n');
                    resolve(null);
                } else if (ch === '\x7F' || ch === '\b') {
                    if (buf.length > 0) {
                        buf = buf.slice(0, -1);
                        process.stdout.write('\b \b');
                    }
                } else {
                    buf += ch;
                    process.stdout.write('*');
                }
            }
            process.stdin.on('data', onKey);
        } else {
            rl.resume();
            rl.question('', ans => {
                const v = ans.trim();
                resolve(v === '' ? def : v);
            });
        }
    });
}

function pause(rl) {
    return new Promise(resolve => {
        process.stdout.write(dim('\n  Press Enter to continue…'));
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        rl.resume();
        rl.once('line', () => resolve());
    });
}

function select(rl, title, message, choices) {
    return showSelect({ rl, title, message, choices, helpers: { dim, bold } });
}

async function notifyDaemonReloadAll() {
    const port = process.env.PORT || 3000;
    try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 1500);
        await fetch(`http://127.0.0.1:${port}/api/autonomous/reload`, { method: 'POST', signal: ctrl.signal });
        clearTimeout(t);
        await notifyDaemon();
        return true;
    } catch {
        return false;
    }
}

function updateAutonomousConfig(updater) {
    const cfg = loadConfig();
    const prevAuto = cfg.autonomous || {};
    const nextAuto = updater(prevAuto);
    saveConfig({ autonomous: nextAuto });
    return nextAuto;
}

// ============================================================================
// 1. OAUTH 2.0 INTEGRATIONS MENU (Gmail, Canva, Figma, Notion, Slack, Linear)
// ============================================================================

async function menuOAuthIntegrations(rl, preselectProviderId = null) {
    while (true) {
        let providerId = preselectProviderId;
        preselectProviderId = null;

        if (!providerId) {
            boxHeader('🔐  OAuth 2.0 Integrations', 'Hubungkan Gmail, Canva, Figma, Notion, Google Workspace, Slack, Linear');
            const providers = listProviders();
            const choices = [
                ...providers.map(p => {
                    const conns = oauthManager.listConnections(p.id);
                    const client = oauthManager.getPublicClientConfig(p.id);
                    const badge = conns.some(c => c.status === 'connected')
                        ? chalk.green(`● connected (${conns.length})`)
                        : (client.configured ? chalk.yellow('○ configured') : dim('○ not configured'));
                    return `${p.name.padEnd(18)} ${badge}`;
                }),
                '← Back',
            ];

            const pick = await select(rl, '🔐  OAuth Integrations', 'Pilih layanan untuk dikonfigurasi / dihubungkan:', choices);
            if (!pick || pick.value === '← Back') return;
            providerId = providers[pick.index].id;
        }

        await pageOAuthProvider(rl, providerId);
    }
}

async function pageOAuthProvider(rl, providerId) {
    while (true) {
        const p = getProvider(providerId);
        if (!p) return;
        const client = oauthManager.getPublicClientConfig(p.id);
        const conns = oauthManager.listConnections(p.id);

        boxHeader(`🔐  ${p.name} (OAuth 2.0)`, p.description);
        console.log('  ' + dim('Docs:       ') + chalk.cyan(p.docsUrl || '-'));
        console.log('  ' + dim('MCP URL:    ') + chalk.white(client.mcpUrl || p.mcpUrl || '(built-in / custom)'));
        console.log('  ' + dim('Client ID:  ') + (client.clientId ? chalk.green(client.clientId) : chalk.red('belum diatur')));
        console.log('  ' + dim('Secret:     ') + (client.hasClientSecret ? chalk.green('✔ tersimpan terenkripsi') : chalk.yellow('belum diatur')));
        console.log('  ' + dim('Redirect:   ') + chalk.white(client.redirectUri));
        console.log('  ' + dim('Scopes:     ') + dim((client.scopes || []).join(' ') || 'default'));

        if (conns.length) {
            console.log('\n  ' + bold('Connected Accounts:'));
            for (const c of conns) {
                const st = c.status === 'connected' ? chalk.green(c.status) : chalk.yellow(c.status);
                console.log(`    ● ${chalk.white(c.accountId)}  [${st}]  exp: ${dim(c.expiresAt || 'n/a')} ${c.hasRefreshToken ? chalk.green('(auto-refresh)') : ''}`);
                if (c.lastError) console.log('      ' + chalk.red(c.lastError));
            }
        } else {
            console.log('\n  ' + dim('Belum ada akun terhubung.'));
        }

        if ((p.setupNotes || []).length) {
            console.log('\n  ' + dim('Catatan Setup:'));
            for (const n of p.setupNotes) console.log('    ' + dim('• ' + n));
        }
        console.log();

        const pick = await select(rl, `🔐  ${p.name}`, 'Pilih aksi:', [
            '🔑  Configure Client ID / Secret / Scopes',
            '🔗  Connect account via OAuth (buka browser)',
            '↻   Reconnect / Refresh token',
            '✖   Disconnect account',
            '← Back',
        ]);

        if (!pick || pick.index === 4) return;

        if (pick.index === 0) {
            console.log();
            const clientId = await ask(rl, 'Client ID:', client.clientId || '');
            if (clientId === null) continue;
            const clientSecret = await ask(rl, 'Client Secret (kosong = pertahankan):', '', { mask: true });
            if (clientSecret === null) continue;
            const redirectUri = await ask(rl, 'Redirect URI:', client.redirectUri || 'http://localhost:3000/api/oauth/callback');
            const scopes = await ask(rl, 'Scopes (pisah spasi):', (client.scopes || []).join(' '));
            const mcpUrl = await ask(rl, 'MCP Endpoint URL (opsional):', client.mcpUrl || p.mcpUrl || '');

            const payload = { clientId, redirectUri, scopes, mcpUrl };
            if (clientSecret) payload.clientSecret = clientSecret;
            oauthManager.saveClientConfig(p.id, payload);
            console.log('\n' + chalk.green(`✔ Konfigurasi OAuth "${p.name}" tersimpan terenkripsi.`));
            await pause(rl);
        } else if (pick.index === 1) {
            if (!client.configured) {
                console.log('\n' + chalk.yellow('⚠ Client ID belum diatur. Pilih "Configure Client ID / Secret" terlebih dahulu.'));
                await pause(rl);
                continue;
            }
            const accountId = await ask(rl, 'Account ID (mis. default / work / personal):', 'default');
            if (!accountId) continue;

            // Parse port from configured redirectUri so it matches the Developer Portal exactly!
            let port = 3000;
            let callbackPath = '/api/oauth/callback';
            try {
                const u = new URL(client.redirectUri);
                port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
                callbackPath = u.pathname || '/api/oauth/callback';
            } catch { /* fallback 3000 */ }

            let cbServer;
            try {
                cbServer = await startTemporaryCallbackServer({
                    host: '127.0.0.1',
                    port,
                    callbackPath,
                    onCallback: (query) => oauthManager.handleCallback(query),
                });
            } catch (err) {
                if (err.code === 'EADDRINUSE') {
                    console.log('\n' + chalk.yellow(`⚠ Port ${port} sedang dipakai (kemungkinan daemon web HAN sedang aktif).`));
                    console.log(dim('  Gunakan port lain (pastikan terdaftar di portal) atau hubungkan via Web UI http://localhost:' + port));
                } else {
                    console.log('\n' + chalk.red('✖ Gagal membuka callback server: ' + err.message));
                }
                await pause(rl);
                continue;
            }

            try {
                const serverName = store.mcpServerNameForOAuth(p.id, accountId);
                const { authUrl } = oauthManager.startAuthorization({
                    providerId: p.id,
                    accountId,
                    label: accountId,
                    mcpServerName: serverName,
                    overrides: { redirectUri: client.redirectUri || cbServer.redirectUri },
                });

                console.log('\n' + chalk.cyan('Membuka browser untuk otorisasi OAuth…'));
                console.log(dim('Jika browser tidak terbuka otomatis, buka URL ini:\n  ') + chalk.underline(authUrl) + '\n');
                if (process.platform === 'win32') exec(`start "" "${authUrl}"`);

                const spinner = ora({ text: dim(`Menunggu callback OAuth di port ${port}…`), color: 'cyan' }).start();
                const conn = await cbServer.waitForCallback;
                spinner.stop();

                console.log(chalk.green(`\n✔ Berhasil terhubung ke ${p.name} (${conn.accountId})!`));
                const targetMcpUrl = client.mcpUrl || p.mcpUrl;
                if (targetMcpUrl) {
                    store.upsertServer(serverName, {
                        transport: p.transport || 'http',
                        url: targetMcpUrl,
                        enabled: true,
                        auth: { type: 'oauth', providerId: p.id, accountId },
                    });
                    console.log(chalk.green(`✔ MCP server "${serverName}" otomatis didaftarkan dengan OAuth.`));
                }
                await notifyDaemonReloadAll();
            } catch (err) {
                console.log('\n' + chalk.red('✖ OAuth gagal: ' + (err.userMessage || err.message)));
            } finally {
                cbServer.close();
            }
            await pause(rl);
        } else if (pick.index === 2) {
            if (!conns.length) { console.log(dim('\n  Belum ada akun terhubung.')); await pause(rl); continue; }
            const acc = conns.length === 1 ? conns[0].accountId : await ask(rl, 'Account ID untuk refresh:', conns[0].accountId);
            const spinner = ora({ text: dim('Refreshing OAuth token…'), color: 'cyan' }).start();
            try {
                await oauthManager.forceRefresh(p.id, acc);
                spinner.stop();
                console.log(chalk.green(`\n✔ Token ${p.name} (${acc}) berhasil diperbarui.`));
            } catch (err) {
                spinner.stop();
                console.log(chalk.red('\n✖ Refresh gagal: ' + (err.userMessage || err.message)));
            }
            await pause(rl);
        } else if (pick.index === 3) {
            if (!conns.length) { console.log(dim('\n  Belum ada akun terhubung.')); await pause(rl); continue; }
            const acc = conns.length === 1 ? conns[0].accountId : await ask(rl, 'Account ID untuk disconnect:', conns[0].accountId);
            const conf = await select(rl, '⚠  Confirm', `Putuskan koneksi ${p.name} (${acc})?`, ['Yes, disconnect', 'Cancel']);
            if (conf?.index === 0) {
                await oauthManager.disconnect(p.id, acc);
                const serverName = store.mcpServerNameForOAuth(p.id, acc);
                if (store.getServerRaw(serverName)) store.setEnabled(serverName, false);
                await notifyDaemonReloadAll();
                console.log(chalk.green(`\n✔ ${p.name} (${acc}) diputuskan.`));
                await pause(rl);
            }
        }
    }
}

// ============================================================================
// 2. EMAIL FILTER & AUTO-TRIAGE MENU
// ============================================================================

async function menuEmailTriage(rl) {
    while (true) {
        const cfg = getEmailTriageConfig();
        const gmailConns = oauthManager.listConnections('gmail');
        const gmailOk = gmailConns.some(c => c.status === 'connected');

        boxHeader('✉   Email Filter & Auto-Triage', 'Baca Gmail, filter penting vs noise dengan AI, kirim ke Telegram/Discord');
        const modeDesc = cfg.realtime
            ? `REAL-TIME tiap ${cfg.pollIntervalSec}s + catch-up saat start`
            : `CRON (${cfg.cron}) + catch-up saat start`;
        console.log('  ' + dim('Gmail OAuth:   ') + (gmailOk ? chalk.green('● TERHUBUNG') : chalk.red('○ BELUM TERHUBUNG')));
        console.log('  ' + dim('Auto-Scan:     ') + (cfg.enabled ? chalk.green(`✔ AKTIF — ${modeDesc}`) : dim('○ NONAKTIF')));
        console.log('  ' + dim('Query Gmail:   ') + chalk.white(cfg.query));
        console.log('  ' + dim('VIP Senders:   ') + dim(cfg.vipSenders.join(', ') || '(kosong)'));
        console.log('  ' + dim('Keywords (+):  ') + dim(cfg.importantKeywords.join(', ')));
        console.log('  ' + dim('Keywords (-):  ') + dim(cfg.ignoreKeywords.join(', ')));
        console.log();

        const pick = await select(rl, '✉   Email Triage', 'Pilih pengaturan:', [
            `⏻   ${cfg.enabled ? 'Nonaktifkan' : 'Aktifkan'} Auto-Scan Email`,
            '🔗  Hubungkan / Kelola Gmail OAuth',
            '🕒  Atur Jadwal Cron & Query Gmail',
            '🎯  Atur VIP Senders & Kata Kunci Filter',
            '▶   Scan Email Sekarang (Test Live)',
            '📋  Lihat Riwayat Filter Email',
            '← Back',
        ]);

        if (!pick || pick.index === 6) return;

        if (pick.index === 0) {
            const nextEnabled = !cfg.enabled;
            updateAutonomousConfig(a => ({ ...a, emailTriage: { ...cfg, enabled: nextEnabled } }));
            await notifyDaemonReloadAll();
            console.log('\n' + chalk.green(`✔ Auto-Scan Email sekarang ${nextEnabled ? 'AKTIF' : 'NONAKTIF'}.`));
            await pause(rl);
        } else if (pick.index === 1) {
            await pageOAuthProvider(rl, 'gmail');
        } else if (pick.index === 2) {
            const modePick = await select(rl, '🕒  Mode Pantau Email', 'Pilih mode pemeriksaan email masuk:', [
                'Real-time tiap 15 detik (0 token saat idle, rekomendasi)',
                'Real-time tiap 20 detik (default)',
                'Real-time tiap 30 detik',
                'Real-time tiap 60 detik',
                'Mode Cron terjadwal (custom)',
                '← Back',
            ]);
            if (!modePick || modePick.index === 5) continue;
            let realtime = true;
            let pollIntervalSec = cfg.pollIntervalSec || 20;
            let cronExpr = cfg.cron;
            if (modePick.index < 4) {
                pollIntervalSec = [15, 20, 30, 60][modePick.index];
            } else {
                realtime = false;
                cronExpr = await ask(rl, 'Cron expression (mis. */10 * * * *):', cfg.cron) || cfg.cron;
            }
            const query = await ask(rl, 'Gmail query:', cfg.query);
            const maxStr = await ask(rl, 'Max email per scan:', String(cfg.maxEmails));

            updateAutonomousConfig(a => ({
                ...a,
                emailTriage: {
                    ...cfg,
                    realtime,
                    pollIntervalSec,
                    cron: cronExpr,
                    query: query || cfg.query,
                    maxEmails: Number(maxStr) || 15,
                },
            }));
            await notifyDaemonReloadAll();
            console.log('\n' + chalk.green('✔ Mode pantau & query Gmail disimpan.'));
            await pause(rl);
        } else if (pick.index === 3) {
            const vip = await ask(rl, 'VIP Senders (pisah koma):', cfg.vipSenders.join(', '));
            const imp = await ask(rl, 'Kata kunci penting (pisah koma):', cfg.importantKeywords.join(', '));
            const ign = await ask(rl, 'Kata kunci abaikan (pisah koma):', cfg.ignoreKeywords.join(', '));
            const split = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);

            updateAutonomousConfig(a => ({
                ...a,
                emailTriage: { ...cfg, vipSenders: split(vip), importantKeywords: split(imp), ignoreKeywords: split(ign) },
            }));
            console.log('\n' + chalk.green('✔ Aturan filter email disimpan.'));
            await pause(rl);
        } else if (pick.index === 4) {
            const spinner = ora({ text: dim('Membaca Gmail & memfilter dengan AI…'), color: 'cyan' }).start();
            try {
                const res = await runEmailTriage();
                spinner.stop();
                console.log('\n' + chalk.green(`✔ Selesai: ${res.checked} diperiksa, ${res.newEmails} baru, ${res.importantCount} PENTING, ${res.ignoredCount} diabaikan.\n`));
                for (const it of (res.items || [])) {
                    const tag = it.isImportant ? chalk.bgGreen.black(` ${it.priority.toUpperCase()} `) : chalk.dim(' ABAIKAN ');
                    console.log(`  ${tag} ${bold(it.subject)}`);
                    console.log(`    ${dim(it.from)} — ${it.summary}`);
                }
            } catch (err) {
                spinner.stop();
                console.log('\n' + chalk.red('✖ Gagal scan email: ' + (err.userMessage || err.message)));
            }
            await pause(rl);
        } else if (pick.index === 5) {
            boxHeader('📋  Riwayat Filter Email', '15 email terakhir yang difilter HAN');
            const items = getTriageHistory(15);
            if (!items.length) {
                console.log(dim('  Belum ada riwayat scan email.'));
            } else {
                for (const it of items) {
                    const tag = it.isImportant ? chalk.green(`[${it.priority.toUpperCase()}]`) : dim('[ABAIKAN]');
                    console.log(`  ${tag} ${bold(it.subject)} ${dim('(' + it.category + ')')}`);
                    console.log(`    ${dim(it.from)} — ${it.summary}`);
                }
            }
            await pause(rl);
        }
    }
}

// ============================================================================
// 3. NOTIFICATIONS MENU (Telegram Bot & Discord Webhook)
// ============================================================================

async function menuNotifications(rl) {
    while (true) {
        const cfg = loadConfig();
        const n = cfg.autonomous?.notifications || {};
        const tgOk = Boolean(n.telegram?.botToken && n.telegram?.chatId);
        const dcOk = Boolean(n.discordWebhookUrl);
        const whOk = Boolean(n.webhookUrl);

        boxHeader('🔔  Notifikasi (Telegram / Discord)', 'Atur channel notifikasi proaktif HAN');
        console.log('  ' + dim('Telegram Bot:     ') + (tgOk ? chalk.green(`✔ aktif (chat_id: ${n.telegram.chatId})`) : dim('○ belum diatur')));
        console.log('  ' + dim('Discord Webhook:  ') + (dcOk ? chalk.green('✔ aktif (URL tersimpan)') : dim('○ belum diatur')));
        console.log('  ' + dim('Generic Webhook:  ') + (whOk ? chalk.green('✔ aktif') : dim('○ belum diatur')));
        console.log();

        const pick = await select(rl, '🔔  Notifikasi', 'Pilih channel untuk diatur:', [
            '✈   Atur Telegram Bot (Token & Chat ID)',
            '💬  Atur Discord Webhook URL',
            '🌐  Atur Generic Webhook URL (opsional)',
            '🧪  Kirim Test Notifikasi Sekarang',
            '← Back',
        ]);

        if (!pick || pick.index === 4) return;

        if (pick.index === 0) {
            console.log(dim('  Tips: Buat bot via @BotFather untuk Bot Token, lalu cek Chat ID via @userinfobot.\n'));
            const token = await ask(rl, 'Telegram Bot Token (kosong = pertahankan, "-" = hapus):', n.telegram?.botToken || '', { mask: true });
            if (token === null) continue;
            const chatId = await ask(rl, 'Telegram Chat ID:', n.telegram?.chatId || '');
            if (chatId === null) continue;

            updateAutonomousConfig(a => ({
                ...a,
                notifications: {
                    ...(a.notifications || {}),
                    telegram: { botToken: token === '-' ? '' : token, chatId: token === '-' ? '' : chatId },
                },
            }));
            console.log('\n' + chalk.green('✔ Konfigurasi Telegram disimpan.'));
            await pause(rl);
        } else if (pick.index === 1) {
            console.log(dim('  Tips: Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL.\n'));
            const url = await ask(rl, 'Discord Webhook URL (kosong = pertahankan, "-" = hapus):', n.discordWebhookUrl || '', { mask: true });
            if (url === null) continue;
            updateAutonomousConfig(a => ({
                ...a,
                notifications: { ...(a.notifications || {}), discordWebhookUrl: url === '-' ? '' : url },
            }));
            console.log('\n' + chalk.green('✔ Discord Webhook disimpan.'));
            await pause(rl);
        } else if (pick.index === 2) {
            const url = await ask(rl, 'Generic Webhook URL ("-" = hapus):', n.webhookUrl || '');
            if (url === null) continue;
            updateAutonomousConfig(a => ({
                ...a,
                notifications: { ...(a.notifications || {}), webhookUrl: url === '-' ? '' : url },
            }));
            console.log('\n' + chalk.green('✔ Generic Webhook disimpan.'));
            await pause(rl);
        } else if (pick.index === 3) {
            const spinner = ora({ text: dim('Mengirim test notifikasi…'), color: 'cyan' }).start();
            try {
                const entry = await notify({
                    title: '🔔 Test Notifikasi Veril CLI',
                    message: 'Notifikasi Veril Autonomous dari CLI berhasil terkirim!',
                    level: 'success',
                    force: true,
                });
                spinner.stop();
                console.log('\n' + chalk.green('✔ Terkirim ke: ') + chalk.white(entry.delivered.join(', ')));
                if (entry.errors.length) console.log(chalk.red('✖ Error: ' + entry.errors.join(', ')));
            } catch (err) {
                spinner.stop();
                console.log('\n' + chalk.red('✖ ' + err.message));
            }
            await pause(rl);
        }
    }
}

// ============================================================================
// 4. AUTONOMOUS POLICY, HEARTBEAT & SCHEDULES MENU
// ============================================================================

async function menuAutonomousPolicy(rl) {
    while (true) {
        const cfg = loadConfig();
        const a = cfg.autonomous || {};
        const policy = a.policy || {};
        const hb = a.heartbeat || {};
        const schedules = Array.isArray(a.schedules) ? a.schedules : [];

        boxHeader('🕒  Daemon Policy, Heartbeat & Cron', 'Atur perilaku otonom HAN saat berjalan di background');
        console.log('  ' + dim('Autonomous Triggers: ') + (a.enabled !== false ? chalk.green('✔ AKTIF') : dim('○ NONAKTIF')));
        console.log('  ' + dim('Heartbeat Goals:     ') + (hb.enabled ? chalk.green(`✔ AKTIF (${hb.cron || '*/15 * * * *'})`) : dim('○ NONAKTIF')));
        console.log('  ' + dim('Auto-approve write:  ') + (policy.autoApproveWrites ? chalk.yellow('✔ ON (hati-hati)') : chalk.green('○ OFF (butuh approval)')));
        console.log('  ' + dim('Max steps (auto/int):') + ` ${a.maxSteps || 8} / ${a.interactiveMaxSteps || 15}`);
        console.log('  ' + dim('Custom Schedules:    ') + `${schedules.filter(s => s.enabled !== false).length}/${schedules.length} aktif`);
        console.log();

        const pick = await select(rl, '🕒  Daemon & Policy', 'Pilih pengaturan:', [
            `⏻   Toggle Autonomous Triggers (${a.enabled !== false ? 'ON' : 'OFF'})`,
            `💓  Toggle Heartbeat Standing Goals (${hb.enabled ? 'ON' : 'OFF'})`,
            `🛡   Toggle Auto-Approve Write Actions (${policy.autoApproveWrites ? 'ON' : 'OFF'})`,
            '⚙   Atur Max Steps (autonomous & interactive)',
            '➕  Tambah Jadwal Cron Autonomous Baru',
            '📋  Kelola / Hapus Jadwal Cron',
            '← Back',
        ]);

        if (!pick || pick.index === 6) return;

        if (pick.index === 0) {
            updateAutonomousConfig(prev => ({ ...prev, enabled: prev.enabled === false }));
            await notifyDaemonReloadAll();
        } else if (pick.index === 1) {
            const next = !hb.enabled;
            let cronExpr = hb.cron || '*/15 * * * *';
            if (next) cronExpr = await ask(rl, 'Interval Heartbeat cron:', cronExpr) || cronExpr;
            updateAutonomousConfig(prev => ({ ...prev, heartbeat: { ...(prev.heartbeat || {}), enabled: next, cron: cronExpr } }));
            await notifyDaemonReloadAll();
        } else if (pick.index === 2) {
            updateAutonomousConfig(prev => ({
                ...prev,
                policy: { ...(prev.policy || {}), autoApproveWrites: !prev.policy?.autoApproveWrites },
            }));
        } else if (pick.index === 3) {
            const autoS = await ask(rl, 'Max steps autonomous:', String(a.maxSteps || 8));
            const intS = await ask(rl, 'Max steps interactive:', String(a.interactiveMaxSteps || 15));
            updateAutonomousConfig(prev => ({
                ...prev,
                maxSteps: Number(autoS) || 8,
                interactiveMaxSteps: Number(intS) || 15,
            }));
        } else if (pick.index === 4) {
            const id = await ask(rl, 'ID jadwal (mis. morning-briefing):', `job_${Date.now().toString().slice(-4)}`);
            const cronExpr = await ask(rl, 'Cron expression (mis. 0 8 * * *):', '0 8 * * *');
            const goal = await ask(rl, 'Goal / perintah untuk HAN:');
            if (!goal) continue;
            updateAutonomousConfig(prev => ({
                ...prev,
                schedules: [...(prev.schedules || []), { id, enabled: true, cron: cronExpr, goal, notifyOnComplete: true }],
            }));
            await notifyDaemonReloadAll();
            console.log('\n' + chalk.green(`✔ Jadwal "${id}" ditambahkan.`));
            await pause(rl);
        } else if (pick.index === 5) {
            if (!schedules.length) { console.log(dim('\n  Belum ada jadwal cron.')); await pause(rl); continue; }
            const r = await select(rl, '📋  Jadwal Cron', 'Pilih jadwal untuk toggle/hapus:', [
                ...schedules.map(s => `[${s.enabled !== false ? chalk.green('ON ') : dim('OFF')}] ${s.id} (${s.cron}) — ${s.goal.slice(0, 35)}`),
                '← Back',
            ]);
            if (!r || r.value === '← Back') continue;
            const target = schedules[r.index];
            const act = await select(rl, target.id, target.goal, ['⏻ Toggle ON/OFF', '🗑 Hapus jadwal', '← Back']);
            if (act?.index === 0) {
                const nextList = schedules.map((s, i) => i === r.index ? { ...s, enabled: s.enabled === false } : s);
                updateAutonomousConfig(prev => ({ ...prev, schedules: nextList }));
                await notifyDaemonReloadAll();
            } else if (act?.index === 1) {
                const nextList = schedules.filter((_, i) => i !== r.index);
                updateAutonomousConfig(prev => ({ ...prev, schedules: nextList }));
                await notifyDaemonReloadAll();
            }
        }
    }
}

// ============================================================================
// MAIN AUTONOMOUS HUB
// ============================================================================

async function autonomousMenu({ initialSection = null } = {}) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

    try {
        if (initialSection === 'oauth') {
            await menuOAuthIntegrations(rl);
        }

        while (true) {
            const cfg = loadConfig();
            const emailCfg = getEmailTriageConfig();
            const n = cfg.autonomous?.notifications || {};
            const oauthCount = oauthManager.listConnections().filter(c => c.status === 'connected').length;

            boxHeader('🤖  Veril Autonomous & Integrations', 'Konfigurasi OAuth, Email Triage, Telegram/Discord, dan Daemon dari CLI');
            console.log('  ' + dim('OAuth Terhubung:  ') + (oauthCount ? chalk.green(`${oauthCount} akun aktif`) : dim('0 akun')));
            console.log('  ' + dim('Email Auto-Scan:  ') + (emailCfg.enabled ? chalk.green(`✔ AKTIF (${emailCfg.cron})`) : dim('○ NONAKTIF')));
            console.log('  ' + dim('Notifikasi:       ') + [
                (n.telegram?.botToken && n.telegram?.chatId) ? chalk.green('Telegram ✔') : dim('Telegram ○'),
                n.discordWebhookUrl ? chalk.green('Discord ✔') : dim('Discord ○'),
            ].join('   '));
            console.log();

            const pick = await select(rl, '🤖  Autonomous Center', 'Apa yang ingin Anda konfigurasi?', [
                '🔐  OAuth Integrations (Gmail, Canva, Figma, Notion, Slack, Linear)',
                '✉   Email Filter & Auto-Triage (Gmail + AI Filter)',
                '🔔  Notifikasi (Telegram Bot & Discord Webhook)',
                '🕒  Daemon Policy, Heartbeat & Cron Schedules',
                '← Back to main menu',
            ]);

            if (!pick || pick.index === 4) break;
            if (pick.index === 0) await menuOAuthIntegrations(rl);
            else if (pick.index === 1) await menuEmailTriage(rl);
            else if (pick.index === 2) await menuNotifications(rl);
            else if (pick.index === 3) await menuAutonomousPolicy(rl);
        }
    } finally {
        rl.close();
    }

    delete require.cache[require.resolve('../index')];
    require('../menu');
}

module.exports = { autonomousMenu, menuOAuthIntegrations, menuEmailTriage, menuNotifications, menuAutonomousPolicy };
