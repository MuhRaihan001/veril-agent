'use strict';

/**
 * Shared HAN CLI Design System.
 * Restrained neutral palette + single muted teal accent, terminal-native typography,
 * responsive width support, zero oversized ASCII banners or heavy background blocks.
 */
const chalk = require('chalk');
const { stripAnsi, loadConfig } = require('./utils');
const pkg = require('../../../package.json');

const VERSION = pkg.version || '2.0.0';

const c = {
    accent:    chalk.hex('#2DD4BF'),
    text:      chalk.hex('#E6EAF0'),
    secondary: chalk.hex('#A0A8B5'),
    muted:     chalk.hex('#727C8C'),
    border:    chalk.hex('#36404E'),
    ok:        chalk.hex('#34D399'),
    warn:      chalk.hex('#FBBF24'),
    err:       chalk.hex('#F87171'),
    code:      chalk.hex('#C7D2FE'),
};

function termWidth() {
    return Math.max(54, Math.min((process.stdout.columns || 100) - 2, 92));
}

function rule(w = termWidth()) {
    return c.border('─'.repeat(w));
}

function padR(str, width) {
    const vis = stripAnsi(str).length;
    return str + ' '.repeat(Math.max(0, width - vis));
}

function buildStatusLine(extra = {}) {
    const cfg = loadConfig();
    const provider = extra.provider || cfg['current-provider'] || 'unconfigured';
    const model = extra.model || cfg['current-models'] || 'no model';
    const agentOn = cfg['agent-mode'] !== false;
    const sandboxOn = Boolean(cfg.sandbox);

    const parts = [
        c.accent.bold('VERIL') + ' ' + c.muted(`v${VERSION}`),
        provider === 'unconfigured'
            ? c.warn('unconfigured')
            : c.secondary(`${provider}/${model}`),
        agentOn ? c.ok('agent') : c.muted('chat'),
    ];

    if (typeof extra.mcpConnected === 'number') {
        parts.push(extra.mcpConnected > 0 ? c.ok(`mcp ${extra.mcpConnected}`) : c.muted('mcp 0'));
    }
    if (sandboxOn) parts.push(c.warn('sandbox'));
    if (extra.right) parts.push(c.muted(extra.right));

    return parts.join(c.border('  ·  '));
}

function printScreenHeader(title, subtitle = '', opts = {}) {
    if (opts.clear !== false) console.clear();
    const w = termWidth();
    console.log();
    console.log('  ' + buildStatusLine(opts.status || {}));
    console.log('  ' + rule(w - 2));
    if (title) {
        console.log('  ' + c.text.bold(title) + (subtitle ? '  ' + c.muted(subtitle) : ''));
        console.log();
    }
}

function printKV(label, value, labelWidth = 18) {
    console.log('  ' + padR(c.muted(label), labelWidth) + value);
}

function printOk(msg)   { console.log('\n  ' + c.ok('✓') + ' ' + c.text(msg)); }
function printWarn(msg) { console.log('\n  ' + c.warn('!') + ' ' + c.warn(msg)); }
function printErr(msg)  { console.log('\n  ' + c.err('✗') + ' ' + c.err(msg)); }
function printInfo(msg) { console.log('\n  ' + c.accent('·') + ' ' + c.secondary(msg)); }

module.exports = {
    VERSION,
    c,
    termWidth,
    rule,
    padR,
    buildStatusLine,
    printScreenHeader,
    printKV,
    printOk,
    printWarn,
    printErr,
    printInfo,
};
