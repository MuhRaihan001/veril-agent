#!/usr/bin/env node
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Always load Veril's own .env even when invoked from another project folder
try {
    require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });
} catch { /* dotenv optional if node_modules not installed yet */ }

if (!fs.existsSync(path.join(__dirname, '../../node_modules'))) {
    console.log('\n  Installing dependencies...\n');
    const result = spawnSync('npm', ['install'], { stdio: 'inherit', shell: true, cwd: path.join(__dirname, '../..') });
    if (result.status !== 0) process.exit(1);
}

const [sub, ...rest] = process.argv.slice(2);

function printCliHelp() {
    const chalk = require('chalk');
    const pkg = require('../../package.json');
    const c = (s) => chalk.hex('#2DD4BF')(s);
    const d = (s) => chalk.hex('#727C8C')(s);
    const h = (s) => chalk.hex('#E6EAF0').bold(s);
    const row = (cmd, desc) => `  ${c(cmd.padEnd(36))} ${d(desc)}`;

    console.log();
    console.log('  ' + chalk.hex('#34D399').bold(`Veril Agent CLI v${pkg.version || '2.0.0'}`) + d('  —  Local-first autonomous AI agent'));
    console.log('  ' + d('Usage: veril [command] [options]'));
    console.log();
    console.log('  ' + h('Workspace & Chat'));
    console.log(row('veril', 'Open interactive main menu'));
    console.log(row('veril chat', 'Start interactive chat in current directory'));
    console.log(row('veril model [provider] [model]', 'Switch active AI model interactively or directly'));
    console.log(row('veril keys [list|add|remove|clear]', 'Manage stacked API key arrays per provider'));
    console.log(row('veril resume', 'Reopen & resume last CLI chat session + workspace'));
    console.log(row('veril briefing', 'Show Morning Briefing per project (changed, pending, next steps)'));
    console.log(row('veril notify test | test-approval', 'Test Telegram / Discord / Webhook notifications & inline buttons'));
    console.log(row('veril setup discord <webhook-url>', 'Save Discord Webhook URL directly from CLI'));
    console.log(row('veril setup telegram.token <token>', 'Save Telegram Bot Token directly from CLI'));
    console.log(row('veril setup telegram.chatId <id>', 'Save Telegram Chat ID directly from CLI'));
    console.log(row('veril web  (or veril open)', 'Auto-start background daemon & open Web UI in browser'));
    console.log();
    console.log('  ' + h('Background Daemon & Boot Auto-Start'));
    console.log(row('veril daemon [--debug on|off]', 'Run Web UI + scheduler in foreground'));
    console.log(row('veril daemon start [--debug on|off]', 'Start silently in background (survives closing terminal)'));
    console.log(row('veril daemon stop | restart', 'Stop or restart the background daemon'));
    console.log(row('veril daemon status', 'Show daemon PID, Web UI port & boot auto-start state'));
    console.log(row('veril daemon logs [n]', 'Print latest n lines from data/daemon-debug.log'));
    console.log(row('veril daemon autostart on|off', 'Enable or disable auto-start on Windows boot'));
    console.log();
    console.log('  ' + h('Global Windows Shortcuts'));
    console.log(row('veril shortcut status', 'Show status of CLI Chat & Web Daemon global hotkeys'));
    console.log(row('veril shortcut set [Ctrl+Alt+V]', 'Set global hotkey to reopen last CLI chat session'));
    console.log(row('veril shortcut web set [Ctrl+Alt+W]', 'Set global hotkey to open Web Daemon in browser'));
    console.log(row('veril shortcut [web] remove', 'Remove installed global shortcut'));
    console.log();
    console.log('  ' + h('MCP Server Management'));
    console.log(row('veril mcp list | test [name]', 'List or test configured MCP servers'));
    console.log(row('veril mcp add|remove|enable|disable', 'Manage MCP server entries'));
    console.log(row('veril mcp import <file.json>', 'Import MCP JSON config (Claude/Cursor/VS Code)'));
    console.log();
    console.log('  ' + h('Other'));
    console.log(row('veril --help  (or -h, help)', 'Show this help message'));
    console.log(row('veril --version  (or -v)', 'Show Veril CLI version'));
    console.log();
}

if (sub === '--help' || sub === '-h' || sub === 'help') {
    printCliHelp();
    process.exit(0);
} else if (sub === '--version' || sub === '-v') {
    const pkg = require('../../package.json');
    console.log(`veril-agent v${pkg.version || '2.0.0'}`);
    process.exit(0);
} else if (sub === 'setup' || (sub && sub.toLowerCase().startsWith('setup.'))) {
    const chalk = require('chalk');
    const { loadConfig, saveConfig, maskApiKey } = require('../config');

    // Support both `veril setup telegram.chatId 123` and `veril setup.telegram.chatId 123`
    let target = '';
    let valueArgs = [];
    if (sub.toLowerCase().startsWith('setup.')) {
        target = sub.slice('setup.'.length).toLowerCase().trim();
        valueArgs = rest;
    } else {
        target = String(rest[0] || '').toLowerCase().trim();
        valueArgs = rest.slice(1);
    }

    // Also support space-separated `veril setup telegram token <val>` / `veril setup telegram chatid <val>`
    if (target === 'telegram' && valueArgs.length >= 2) {
        const subKey = String(valueArgs[0] || '').toLowerCase();
        if (subKey === 'token' || subKey === 'bottoken') {
            target = 'telegram.token';
            valueArgs = valueArgs.slice(1);
        } else if (subKey === 'chatid' || subKey === 'chat_id' || subKey === 'id') {
            target = 'telegram.chatid';
            valueArgs = valueArgs.slice(1);
        }
    }

    const cfg = loadConfig();
    const auto = cfg.autonomous || {};
    const notif = auto.notifications || {};
    const tg = notif.telegram || {};

    const saveNotif = (patch) => {
        saveConfig({
            autonomous: {
                ...auto,
                notifications: {
                    ...notif,
                    ...patch,
                    telegram: {
                        ...tg,
                        ...(patch.telegram || {}),
                    },
                },
            },
        });
    };

    const isClear = (v) => ['clear', 'remove', 'off', 'none'].includes(String(v || '').toLowerCase());

    if (!target || target === 'status' || target === 'list') {
        console.log();
        console.log('  ' + chalk.hex('#E6EAF0').bold('Veril Notification Setup'));
        console.log(`    Telegram Bot Token : ${tg.botToken ? chalk.green(maskApiKey(tg.botToken)) : chalk.dim('not set')}`);
        console.log(`    Telegram Chat ID   : ${tg.chatId ? chalk.green(String(tg.chatId)) : chalk.dim('not set')}`);
        console.log(`    Discord Webhook    : ${notif.discordWebhookUrl ? chalk.green(maskApiKey(notif.discordWebhookUrl)) : chalk.dim('not set')}`);
        console.log();
        console.log('  ' + chalk.dim('Quick setup commands:'));
        console.log('    ' + chalk.hex('#2DD4BF')('veril setup discord <webhook-url>'));
        console.log('    ' + chalk.hex('#2DD4BF')('veril setup telegram.token <bot-token>'));
        console.log('    ' + chalk.hex('#2DD4BF')('veril setup telegram.chatId <chat-id>'));
        console.log();
        process.exit(0);
    } else if (target === 'discord' || target === 'discord.webhook' || target === 'discord.url') {
        const val = String(valueArgs[0] || '').trim();
        if (!val) {
            console.error('\n  ✖ Usage: veril setup discord <webhook-url>\n');
            process.exit(1);
        }
        if (isClear(val)) {
            saveNotif({ discordWebhookUrl: '' });
            console.log('\n  ' + chalk.green('✓') + ' Discord Webhook URL cleared.\n');
        } else {
            if (!/^https?:\/\/.+/i.test(val)) {
                console.error('\n  ✖ Invalid Discord Webhook URL (must start with https://).\n');
                process.exit(1);
            }
            saveNotif({ discordWebhookUrl: val });
            console.log('\n  ' + chalk.green('✓') + ` Discord Webhook saved (${maskApiKey(val)}).`);
            console.log('    ' + chalk.dim('Run `veril notify test` to verify delivery.\n'));
        }
        process.exit(0);
    } else if (target === 'telegram.token' || target === 'telegram.bottoken') {
        const val = String(valueArgs[0] || '').trim();
        if (!val) {
            console.error('\n  ✖ Usage: veril setup telegram.token <bot-token>\n');
            process.exit(1);
        }
        if (isClear(val)) {
            saveNotif({ telegram: { botToken: '' } });
            console.log('\n  ' + chalk.green('✓') + ' Telegram Bot Token cleared.\n');
        } else {
            saveNotif({ telegram: { botToken: val } });
            console.log('\n  ' + chalk.green('✓') + ` Telegram Bot Token saved (${maskApiKey(val)}).`);
            console.log('    ' + chalk.dim('Next: set chatId with `veril setup telegram.chatId <id>`, then `veril daemon restart`.\n'));
        }
        process.exit(0);
    } else if (target === 'telegram.chatid' || target === 'telegram.chat_id' || target === 'telegram.id') {
        const val = String(valueArgs[0] || '').trim();
        if (!val) {
            console.error('\n  ✖ Usage: veril setup telegram.chatId <chat-id>\n');
            process.exit(1);
        }
        if (isClear(val)) {
            saveNotif({ telegram: { chatId: '' } });
            console.log('\n  ' + chalk.green('✓') + ' Telegram Chat ID cleared.\n');
        } else {
            saveNotif({ telegram: { chatId: val } });
            console.log('\n  ' + chalk.green('✓') + ` Telegram Chat ID saved (${val}).`);
            console.log('    ' + chalk.dim('Run `veril daemon restart` and `veril notify test` to verify.\n'));
        }
        process.exit(0);
    } else if (target === 'telegram' && valueArgs.length >= 2) {
        const [botToken, chatId] = valueArgs.map(v => String(v || '').trim());
        saveNotif({ telegram: { botToken, chatId } });
        console.log('\n  ' + chalk.green('✓') + ` Telegram Bot Token (${maskApiKey(botToken)}) & Chat ID (${chatId}) saved.`);
        console.log('    ' + chalk.dim('Run `veril daemon restart` and `veril notify test` to verify.\n'));
        process.exit(0);
    } else {
        console.error(`\n  ✖ Unknown setup target "${target}".`);
        console.error('  Usage:');
        console.error('    veril setup status');
        console.error('    veril setup discord <webhook-url>');
        console.error('    veril setup telegram.token <bot-token>');
        console.error('    veril setup telegram.chatId <chat-id>\n');
        process.exit(1);
    }
} else if (sub === 'model' || sub === 'models') {
    const readline = require('readline');
    const chalk = require('chalk');
    const { showSelect } = require('./ui/select');
    const { loadConfig, saveConfig, VALID_PROVIDERS } = require('../agents/utils/config');
    const { getProvidersSummary } = require('../agents/utils/failover');

    (async () => {
        const summary = getProvidersSummary();
        if (rest.length > 0) {
            let provider = null;
            let model = null;
            if (VALID_PROVIDERS.includes(rest[0].toLowerCase())) {
                provider = rest[0].toLowerCase();
                model = rest.slice(1).join(' ').trim();
                if (!model) {
                    const pInfo = summary.providers.find(p => p.provider === provider);
                    model = pInfo?.model || pInfo?.defaultModel || '';
                }
            } else {
                const q = rest.join(' ').toLowerCase();
                const match = summary.catalog.find(m => m.id.toLowerCase() === q || m.id.toLowerCase().includes(q));
                provider = match ? match.provider : (summary.currentProvider || 'gemini');
                model = match ? match.id : rest.join(' ').trim();
            }
            const cur = loadConfig();
            saveConfig({
                'current-provider': provider,
                'current-models': model,
                providerModels: { ...(cur.providerModels || {}), [provider]: model },
            });
            console.log(`\n  ✓ Switched model → ${provider} / ${model}\n`);
            process.exit(0);
        }

        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        const icon = (p) => ({ gemini: '✦', claude: '✴', openai: '◎' }[p] || '•');
        const choices = summary.catalog.map(m => {
            const mark = m.isActive ? '✓ ' : '  ';
            const keys = m.configured ? `[${m.readyKeyCount}/${m.keyCount || 1} keys]` : '[no key]';
            return `${mark}${icon(m.provider)} ${m.label} (${m.provider} · ${m.tier || 'std'}) ${keys}`;
        });
        choices.push('  ← Cancel');

        const picked = await showSelect({
            rl,
            title: 'Switch Model',
            message: `Current: ${summary.currentProvider || 'none'} / ${summary.currentModel || 'none'}`,
            choices,
        });
        rl.close();
        if (!picked || picked.index >= summary.catalog.length) process.exit(0);
        const chosen = summary.catalog[picked.index];
        const cur = loadConfig();
        saveConfig({
            'current-provider': chosen.provider,
            'current-models': chosen.id,
            providerModels: { ...(cur.providerModels || {}), [chosen.provider]: chosen.id },
        });
        console.log(`\n  ${chalk.green('✓')} Switched model → ${chosen.provider} / ${chosen.id}\n`);
        process.exit(0);
    })().catch(err => {
        console.error('  ✖ ' + (err.message || err));
        process.exit(1);
    });
} else if (sub === 'keys' || sub === 'apikeys') {
    const chalk = require('chalk');
    const { saveConfig, VALID_PROVIDERS, normalizeApiKeys, parseApiKeysInput, getProviderApiKeys } = require('../agents/utils/config');
    const { getProvidersSummary, clearCooldown } = require('../agents/utils/failover');
    const action = (rest[0] || 'list').toLowerCase();

    if (action === 'add') {
        const provider = (rest[1] || '').toLowerCase();
        const raw = rest.slice(2).join(',');
        if (!VALID_PROVIDERS.includes(provider) || !raw.trim()) {
            console.error('\n  ✖ Usage: veril keys add <gemini|claude|openai> <token1> [token2 ...]\n');
            process.exit(1);
        }
        const incoming = parseApiKeysInput(raw);
        const merged = normalizeApiKeys([...getProviderApiKeys(provider), ...incoming]);
        saveConfig({ [`${provider}-api-key`]: merged });
        console.log(`\n  ${chalk.green('✓')} Added ${incoming.length} key(s) to ${provider} (total: ${merged.length}).\n`);
        process.exit(0);
    } else if (action === 'remove' || action === 'rm' || action === 'del') {
        const provider = (rest[1] || '').toLowerCase();
        const num = Number(rest[2]);
        if (!VALID_PROVIDERS.includes(provider) || !Number.isInteger(num) || num < 1) {
            console.error('\n  ✖ Usage: veril keys remove <gemini|claude|openai> <key-number>\n');
            process.exit(1);
        }
        const list = getProviderApiKeys(provider);
        if (num > list.length) {
            console.error(`\n  ✖ ${provider} only has ${list.length} key(s).\n`);
            process.exit(1);
        }
        list.splice(num - 1, 1);
        saveConfig({ [`${provider}-api-key`]: list });
        clearCooldown(provider);
        console.log(`\n  ${chalk.green('✓')} Removed key #${num} from ${provider} (remaining: ${list.length}).\n`);
        process.exit(0);
    } else if (action === 'clear') {
        const provider = (rest[1] || '').toLowerCase();
        if (!VALID_PROVIDERS.includes(provider)) {
            console.error('\n  ✖ Usage: veril keys clear <gemini|claude|openai>\n');
            process.exit(1);
        }
        saveConfig({ [`${provider}-api-key`]: [] });
        clearCooldown(provider);
        console.log(`\n  ${chalk.green('✓')} Cleared all API keys for ${provider}.\n`);
        process.exit(0);
    } else {
        const summary = getProvidersSummary();
        console.log(`\n  Veril API Key Pools  (Auto-Failover: ${summary.autoFailover ? 'ON' : 'OFF'})\n`);
        for (const p of summary.providers) {
            console.log(`  ${p.provider.toUpperCase()}${p.isCurrent ? ' (active)' : ''}  —  model: ${p.model || p.defaultModel}`);
            if (!p.keys.length) {
                console.log('    (no keys configured)');
            } else {
                for (const k of p.keys) {
                    console.log(`    #${k.index + 1}  ${k.masked}  [${k.status}]`);
                }
            }
        }
        console.log('\n  Usage: veril keys add <provider> <token1> [token2]  |  veril keys remove <provider> <#>\n');
        process.exit(0);
    }
} else if (sub === 'mcp') {
    // Non-interactive MCP management: `veril mcp list|add|remove|enable|disable|test|import|export`
    require('./mcp-cli').run(rest)
        .then(code => process.exit(code))
        .catch(err => { console.error('✖ ' + err.message); process.exit(1); });
} else if (sub === 'chat' || sub === 'resume') {
    if (sub === 'resume' || rest.includes('--resume') || rest.includes('-r')) {
        process.env.VERIL_RESUME = '1';
    }
    require('./ui/chat');
} else if (sub === 'briefing') {
    const { generateAllMorningBriefings } = require('../projects/morning-briefing');
    const hours = Number(rest[0]) || 24;
    const res = generateAllMorningBriefings({ sinceHours: hours });
    console.log('\n' + res.markdown + '\n');
    process.exit(0);
} else if (sub === 'notify') {
    const { notify } = require('../autonomous/notifier');
    const { queueApproval } = require('../autonomous/policy');
    const action = (rest[0] || 'test').toLowerCase();

    (async () => {
        if (action === 'test') {
            const entry = await notify({
                title: 'Veril Notification Test',
                message: 'Test notification from Veril CLI (Telegram / Discord / Webhook).',
                level: 'success',
                force: true,
            });
            console.log('\n  ✓ Notification test dispatched');
            console.log(`    Delivered : ${(entry.delivered || []).join(', ') || 'none'}`);
            if ((entry.errors || []).length) {
                console.log(`    Errors    : ${entry.errors.join(', ')}`);
            }
            console.log();
        } else if (action === 'test-approval' || action === 'approval') {
            const apr = queueApproval({
                toolName: 'run_shell',
                args: { command: 'echo Veril Telegram approval test OK' },
                source: 'cli-test',
                reason: 'Manual test of Telegram inline Approve / Reject buttons',
            });
            const entry = await notify({
                title: 'Approval · run_shell',
                level: 'warning',
                approvalId: apr.id,
                force: true,
                message: `echo Veril Telegram approval test OK\n\nSource: cli-test · ID: ${apr.id}`,
            });
            console.log('\n  ✓ Test approval card dispatched');
            console.log(`    Approval  : ${apr.id}`);
            console.log(`    Delivered : ${(entry.delivered || []).join(', ') || 'none'}`);
            if ((entry.errors || []).length) {
                console.log(`    Errors    : ${entry.errors.join(', ')}`);
            }
            console.log('    Tap [ ✓ Approve ] or [ ✕ Reject ] in Telegram (make sure `veril daemon` is running).\n');
        } else if (action === 'send') {
            const msg = rest.slice(1).join(' ').trim();
            if (!msg) {
                console.error('  ✖ Usage: veril notify send "<message>"');
                process.exit(1);
            }
            const entry = await notify({
                title: 'Veril CLI',
                message: msg,
                level: 'info',
                force: true,
            });
            console.log(`\n  ✓ Sent → [${(entry.delivered || []).join(', ')}]\n`);
        } else {
            console.log('\n  Usage: veril notify test | test-approval | send "<message>"\n');
        }
        process.exit(0);
    })().catch(err => {
        console.error('  ✖ ' + (err.message || err));
        process.exit(1);
    });
} else if (sub === 'open' || sub === 'web') {
    const bg = require('../autonomous/background');
    bg.openWebDaemon()
        .then(r => {
            console.log(`\n  ✓ Opened Veril Web Workspace: ${r.url}${r.startedNow ? ' (background daemon started automatically)' : ''}\n`);
        })
        .catch(err => {
            console.error('  ✖ ' + (err.message || err));
            process.exit(1);
        });
} else if (sub === 'shortcut') {
    const bg = require('../autonomous/background');
    const first = (rest[0] || 'status').toLowerCase();
    try {
        if (first === 'web' || first === 'daemon') {
            const subAct = (rest[1] || 'status').toLowerCase();
            if (subAct === 'set' || subAct === 'install') {
                const hotkey = rest[2] || 'Ctrl+Alt+W';
                const res = bg.installWebShortcut(hotkey);
                console.log(`\n  ✓ Global Web Daemon shortcut installed: ${res.hotkey}`);
                console.log(`    Shortcut : ${res.shortcutPath}`);
                console.log(`    Press ${res.hotkey} anytime to auto-start daemon (if needed) & open Web UI in browser.\n`);
            } else if (subAct === 'remove' || subAct === 'delete' || subAct === 'off') {
                bg.removeWebShortcut();
                console.log('\n  ✓ Global Web Daemon shortcut removed.\n');
            } else if (subAct === 'status') {
                const ws = bg.getWebShortcutStatus();
                console.log('\n  Veril Global Web Daemon Shortcut');
                console.log(`    Status   : ${ws.installed ? `ACTIVE (${ws.hotkey})` : 'NOT INSTALLED'}`);
                console.log(`    Shortcut : ${ws.shortcutPath || 'N/A'}`);
                console.log('    Usage    : veril shortcut web set Ctrl+Alt+W  |  veril shortcut web remove\n');
            } else {
                const res = bg.installWebShortcut(rest[1]);
                console.log(`\n  ✓ Global Web Daemon shortcut installed: ${res.hotkey}`);
                console.log(`    Shortcut : ${res.shortcutPath}\n`);
            }
        } else if (first === 'set' || first === 'install') {
            const hotkey = rest[1] || 'Ctrl+Alt+V';
            const res = bg.installCliShortcut(hotkey);
            console.log(`\n  ✓ Global CLI shortcut installed: ${res.hotkey}`);
            console.log(`    Terminal : ${res.terminal}`);
            console.log(`    Shortcut : ${res.shortcutPath}`);
            console.log(`    Press ${res.hotkey} anytime to reopen your last Veril chat session.\n`);
        } else if (first === 'remove' || first === 'delete' || first === 'off') {
            bg.removeCliShortcut();
            console.log('\n  ✓ Global CLI shortcut removed.\n');
        } else if (first === 'status') {
            const st = bg.getCliShortcutStatus();
            const ws = bg.getWebShortcutStatus();
            console.log('\n  Veril Global Shortcuts');
            console.log(`    CLI Chat   : ${st.installed ? `ACTIVE (${st.hotkey})` : 'NOT INSTALLED'}`);
            console.log(`    Web Daemon : ${ws.installed ? `ACTIVE (${ws.hotkey})` : 'NOT INSTALLED'}`);
            console.log('    Usage      : veril shortcut set Ctrl+Alt+V      |  veril shortcut remove');
            console.log('                 veril shortcut web set Ctrl+Alt+W  |  veril shortcut web remove\n');
        } else {
            // Allow shorthand: `veril shortcut Ctrl+Alt+V`
            const res = bg.installCliShortcut(rest[0]);
            console.log(`\n  ✓ Global CLI shortcut installed: ${res.hotkey}`);
            console.log(`    Shortcut : ${res.shortcutPath}\n`);
        }
    } catch (err) {
        console.error('  ✖ ' + (err.message || err));
        process.exit(1);
    }
} else if (sub === 'daemon') {
    // Parse optional `--debug on|off` (or `--debug=on|off`) anywhere in args
    let debugFlag = true; // default: debug ON
    const positional = [];
    for (let i = 0; i < rest.length; i++) {
        const arg = rest[i];
        if (arg === '--debug' || arg === '-d') {
            const next = rest[i + 1];
            if (next && !next.startsWith('-')) {
                const v = next.toLowerCase();
                if (v === 'on' || v === 'true' || v === '1') {
                    debugFlag = true;
                    i++;
                } else if (v === 'off' || v === 'false' || v === '0') {
                    debugFlag = false;
                    i++;
                } else {
                    console.error(`  ✖ Invalid value for --debug: "${next}". Use "on" or "off".`);
                    process.exit(1);
                }
            } else {
                debugFlag = true;
            }
        } else if (arg.startsWith('--debug=')) {
            const v = arg.slice('--debug='.length).toLowerCase();
            if (v === 'on' || v === 'true' || v === '1') debugFlag = true;
            else if (v === 'off' || v === 'false' || v === '0') debugFlag = false;
            else {
                console.error(`  ✖ Invalid value for --debug: "${v}". Use "on" or "off".`);
                process.exit(1);
            }
        } else {
            positional.push(arg);
        }
    }

    const action = (positional[0] || '').toLowerCase();
    if (!action || action === 'fg' || action === 'foreground') {
        process.env.VERIL_DEBUG = debugFlag ? '1' : '0';
        require('../../server').startServer();
    } else {
        const bg = require('../autonomous/background');
        try {
            if (action === 'start' || action === 'bg' || action === 'background') {
                const res = bg.startBackground({ debug: debugFlag });
                if (res.alreadyRunning) {
                    console.log(`\n  • Veril daemon is already running in background (PID ${res.pid}, http://localhost:${res.port}, debug: ${res.debug ? 'ON' : 'OFF'})`);
                } else {
                    console.log(`\n  ✓ Veril daemon started in background (PID ${res.pid})`);
                    console.log(`    Web UI : http://localhost:${res.port}`);
                    console.log(`    Debug  : ${res.debug ? 'ON' : 'OFF'}`);
                    if (res.debug) console.log(`    Logs   : ${res.logFile}`);
                    console.log('    You can safely close this terminal — Veril stays running until `veril daemon stop` or End Task.\n');
                }
            } else if (action === 'stop') {
                const res = bg.stopBackground();
                if (res.wasRunning) console.log(`\n  ✓ Stopped Veril background daemon (PID ${res.pid}).\n`);
                else console.log('\n  • Veril background daemon is not running.\n');
            } else if (action === 'restart') {
                bg.stopBackground();
                const res = bg.startBackground({ debug: debugFlag });
                console.log(`\n  ✓ Restarted Veril background daemon (PID ${res.pid}, http://localhost:${res.port}, debug: ${res.debug ? 'ON' : 'OFF'}).\n`);
            } else if (action === 'status') {
                const st = bg.getBackgroundStatus();
                console.log('\n  Veril Daemon Status');
                console.log(`    State           : ${st.running ? `RUNNING (PID ${st.pid})` : 'STOPPED'}`);
                console.log(`    Web UI          : http://localhost:${st.port}`);
                if (st.running) console.log(`    Debug Logs      : ${st.debug ? 'ON' : 'OFF'}`);
                if (st.startedAt) console.log(`    Started At      : ${st.startedAt}`);
                console.log(`    Auto-Start Boot : ${st.autoStartOnBoot ? 'ENABLED' : 'DISABLED'}`);
                console.log(`    Debug Log File  : ${st.logFile}\n`);
            } else if (action === 'logs') {
                const count = Math.min(Math.max(Number(positional[1]) || 40, 5), 300);
                const out = bg.tailLogs(count);
                console.log(out || '\n  (No daemon debug logs yet.)\n');
            } else if (action === 'autostart') {
                const mode = (positional[1] || '').toLowerCase();
                if (!mode) {
                    const enabled = bg.isAutoStartEnabled();
                    console.log(`\n  • Auto-start on Windows boot is currently ${enabled ? 'ENABLED' : 'DISABLED'}.`);
                    console.log('    Use `veril daemon autostart on` or `veril daemon autostart off`.\n');
                } else if (mode === 'on' || mode === 'enable' || mode === 'true') {
                    const r = bg.enableAutoStart();
                    console.log('\n  ✓ Auto-start on Windows boot ENABLED.');
                    console.log(`    Startup launcher: ${r.startupPath}\n`);
                } else if (mode === 'off' || mode === 'disable' || mode === 'false') {
                    bg.disableAutoStart();
                    console.log('\n  ✓ Auto-start on Windows boot DISABLED.\n');
                } else {
                    console.error(`  ✖ Unknown autostart option "${mode}". Use "on" or "off".`);
                    process.exit(1);
                }
            } else {
                console.log('\n  Usage: veril daemon [start|stop|restart|status|logs|autostart on|off] [--debug on|off]');
                console.log('         veril daemon [--debug on|off]   (run in foreground)\n');
            }
        } catch (err) {
            console.error('  ✖ ' + (err.message || err));
            process.exit(1);
        }
    }
} else {
    require('./menu');
}
