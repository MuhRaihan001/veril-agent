#!/usr/bin/env node
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Always load Veril's own .env even when invoked from another project folder
try {
    require('dotenv').config({ path: path.join(__dirname, '../../.env') });
} catch { /* dotenv optional if node_modules not installed yet */ }

if (!fs.existsSync(path.join(__dirname, '../../node_modules'))) {
    console.log('\n  Installing dependencies...\n');
    const result = spawnSync('npm', ['install'], { stdio: 'inherit', shell: true, cwd: path.join(__dirname, '../..') });
    if (result.status !== 0) process.exit(1);
}

const [sub, ...rest] = process.argv.slice(2);

if (sub === 'mcp') {
    // Non-interactive MCP management: `veril mcp list|add|remove|enable|disable|test|import|export`
    require('./mcp-cli').run(rest)
        .then(code => process.exit(code))
        .catch(err => { console.error('✖ ' + err.message); process.exit(1); });
} else if (sub === 'chat' || sub === 'resume') {
    if (sub === 'resume' || rest.includes('--resume') || rest.includes('-r')) {
        process.env.VERIL_RESUME = '1';
    }
    require('./ui/chat');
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
    const action = (rest[0] || '').toLowerCase();
    if (!action || action === 'fg' || action === 'foreground') {
        require('../../server').startServer();
    } else {
        const bg = require('../autonomous/background');
        try {
            if (action === 'start' || action === 'bg' || action === 'background') {
                const res = bg.startBackground();
                if (res.alreadyRunning) {
                    console.log(`\n  • Veril daemon is already running in background (PID ${res.pid}, http://localhost:${res.port})`);
                } else {
                    console.log(`\n  ✓ Veril daemon started in background (PID ${res.pid})`);
                    console.log(`    Web UI : http://localhost:${res.port}`);
                    console.log(`    Logs   : ${res.logFile}`);
                    console.log('    You can safely close this terminal — Veril stays running until `veril daemon stop` or End Task.\n');
                }
            } else if (action === 'stop') {
                const res = bg.stopBackground();
                if (res.wasRunning) console.log(`\n  ✓ Stopped Veril background daemon (PID ${res.pid}).\n`);
                else console.log('\n  • Veril background daemon is not running.\n');
            } else if (action === 'restart') {
                bg.stopBackground();
                const res = bg.startBackground();
                console.log(`\n  ✓ Restarted Veril background daemon (PID ${res.pid}, http://localhost:${res.port}).\n`);
            } else if (action === 'status') {
                const st = bg.getBackgroundStatus();
                console.log('\n  Veril Daemon Status');
                console.log(`    State           : ${st.running ? `RUNNING (PID ${st.pid})` : 'STOPPED'}`);
                console.log(`    Web UI          : http://localhost:${st.port}`);
                if (st.startedAt) console.log(`    Started At      : ${st.startedAt}`);
                console.log(`    Auto-Start Boot : ${st.autoStartOnBoot ? 'ENABLED' : 'DISABLED'}`);
                console.log(`    Debug Log File  : ${st.logFile}\n`);
            } else if (action === 'logs') {
                const count = Math.min(Math.max(Number(rest[1]) || 40, 5), 300);
                const out = bg.tailLogs(count);
                console.log(out || '\n  (No daemon debug logs yet.)\n');
            } else if (action === 'autostart') {
                const mode = (rest[1] || '').toLowerCase();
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
                console.log('\n  Usage: veril daemon [start|stop|restart|status|logs|autostart on|off]');
                console.log('         veril daemon          (run in foreground with live terminal logs)\n');
            }
        } catch (err) {
            console.error('  ✖ ' + (err.message || err));
            process.exit(1);
        }
    }
} else {
    require('./menu');
}
