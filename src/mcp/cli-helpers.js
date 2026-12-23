'use strict';

/**
 * Small helpers shared by the interactive MCP menu (mcp-config.js) and the
 * non-interactive `start-han mcp ...` commands (mcp-cli.js).
 */
const chalk = require('chalk');
const store = require('./config-store');

const STATUS_STYLE = {
    connected: s => chalk.green(s),
    error: s => chalk.red(s),
    disabled: s => chalk.dim(s),
    not_connected: s => chalk.yellow(s),
    connecting: s => chalk.yellow(s),
};

function describeServer(s) {
    if (s.transport === 'stdio') {
        return `${s.command} ${(s.args || []).map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`.trim();
    }
    return s.url;
}

function printServerTable(servers, liveStatus = null) {
    if (!servers.length) {
        console.log(chalk.dim('  Belum ada MCP server. Tambahkan dengan menu "Add server" atau `start-han mcp add`.'));
        return;
    }
    for (const s of servers) {
        const live = liveStatus?.[s.name];
        const state = live?.status || (s.enabled ? 'enabled' : 'disabled');
        const style = STATUS_STYLE[state] || (x => (s.enabled ? chalk.cyan(x) : chalk.dim(x)));
        console.log(
            '  ' + (s.enabled ? chalk.green('●') : chalk.dim('○')) + ' ' +
            chalk.bold.white(s.name.padEnd(20)) +
            chalk.dim(`[${s.transport}] `) +
            style(state) +
            (live?.toolCount ? chalk.dim(`  · ${live.toolCount} tools`) : '')
        );
        console.log('    ' + chalk.dim(describeServer(s)));
        const envKeys = Object.keys(s.env || {});
        if (envKeys.length) console.log('    ' + chalk.dim('env: ' + envKeys.map(k => `${k}=${s.env[k]}`).join('  ')));
        const hdrKeys = Object.keys(s.headers || {});
        if (hdrKeys.length) console.log('    ' + chalk.dim('headers: ' + hdrKeys.map(k => `${k}: ${s.headers[k]}`).join('  ')));
        if (s.defaultRiskLevel) console.log('    ' + chalk.dim(`risk: ${s.defaultRiskLevel}`));
        if (live?.error) console.log('    ' + chalk.red(live.error.split('\n')[0]));
    }
}

function printTestResult(result) {
    if (result.ok) {
        console.log(chalk.green(`  ✔ Connected in ${(result.durationMs / 1000).toFixed(1)}s — ${result.tools.length} tools`));
        for (const t of result.tools) {
            console.log('    ' + chalk.cyan('•') + ' ' + chalk.white(t.name) + chalk.dim(` [${t.riskLevel}] `) +
                chalk.dim((t.description || '').replace(/\s+/g, ' ').slice(0, 90)));
        }
    } else {
        console.log(chalk.red('  ✖ Connection failed'));
        for (const line of String(result.error || '').split('\n').slice(0, 14)) {
            console.log('    ' + chalk.red(line));
        }
    }
}

/**
 * If the web daemon (server.js) is running, ask it to reload MCP connections so
 * changes made from the CLI take effect immediately in the web UI too.
 */
async function notifyDaemon() {
    const port = process.env.PORT || 3000;
    try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 1500);
        const res = await fetch(`http://127.0.0.1:${port}/api/mcp/reload`, { method: 'POST', signal: ctrl.signal });
        clearTimeout(t);
        return res.ok;
    } catch {
        return false;
    }
}

/** Common Claude Desktop config location, for one-click import. */
function claudeDesktopConfigPath() {
    const path = require('path');
    const os = require('os');
    if (process.platform === 'win32') return path.join(process.env.APPDATA || '', 'Claude', 'claude_desktop_config.json');
    if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
    return path.join(os.homedir(), '.config', 'Claude', 'claude_desktop_config.json');
}

module.exports = { store, printServerTable, printTestResult, notifyDaemon, describeServer, claudeDesktopConfigPath };
