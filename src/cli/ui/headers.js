'use strict';

const os = require('os');
const chalk = require('chalk');
const { loadConfig, stripAnsi, wrapText, formatNumber } = require('./utils');
const { c, termWidth, rule, VERSION } = require('./theme');

// 12x10 pixel-art "V" rendered into 5 crisp terminal rows via Unicode half-blocks
const V_BITMAP = [
    '111000000111',
    '111000000111',
    '011100001110',
    '011100001110',
    '001110011100',
    '001110011100',
    '000111111000',
    '000111111000',
    '000011110000',
    '000001100000',
];

// Green gradient palette (top-bright mint → vibrant emerald → deep jade)
const V_ROW_COLORS = [
    '#86EFAC',
    '#4ADE80',
    '#34D399',
    '#22C55E',
    '#16A34A',
    '#10B981',
    '#059669',
    '#047857',
    '#065F46',
    '#064E3B',
];

function renderVLogoLines() {
    const lines = [];
    for (let r = 0; r < V_BITMAP.length; r += 2) {
        const topRow = V_BITMAP[r];
        const botRow = V_BITMAP[r + 1] || '0'.repeat(topRow.length);
        const topColor = V_ROW_COLORS[r] || '#22C55E';
        const botColor = V_ROW_COLORS[r + 1] || topColor;
        let out = '';
        for (let col = 0; col < topRow.length; col++) {
            const t = topRow[col] === '1';
            const b = botRow[col] === '1';
            if (t && b) {
                out += chalk.hex(topColor).bgHex(botColor)('▀');
            } else if (t) {
                out += chalk.hex(topColor)('▀');
            } else if (b) {
                out += chalk.hex(botColor)('▄');
            } else {
                out += ' ';
            }
        }
        lines.push(out);
    }
    return lines;
}

function formatCwdShort() {
    const cwd = process.cwd();
    const home = os.homedir();
    const short = cwd.startsWith(home) ? '~' + cwd.slice(home.length) : cwd;
    return short.replace(/\\/g, '/');
}

function renderTokenBar(used, limit) {
    if (!used) return '';
    const label = formatNumber(used);
    if (!limit) return c.muted(`${label} tok`);

    const ratio = Math.min(1, used / limit);
    const filled = Math.round(ratio * 8);
    const color = ratio > 0.85 ? c.err : ratio > 0.6 ? c.warn : c.ok;
    return color('▪'.repeat(filled)) + c.border('·'.repeat(8 - filled)) + c.muted(` ${label}/${formatNumber(limit)}`);
}

function printHeader(_utils, { temporary = false, clear = true } = {}) {
    if (clear) console.clear();
    const w = termWidth();
    const cfg = loadConfig();
    const provider = cfg['current-provider'] || 'unconfigured';
    const model = cfg['current-models'] || 'no model';
    const mode = cfg['agent-mode'] === false ? 'chat' : 'agent';
    const sandbox = cfg.sandbox ? 'sandbox on' : 'sandbox off';
    const tempTag = temporary ? '  ·  ' + chalk.hex('#A78BFA')('incognito') : '';

    let mcpEnabled = 0;
    try {
        const mcpStore = require('../../mcp/config-store');
        mcpEnabled = mcpStore.listServers().filter(s => s.enabled).length;
    } catch { /* non-fatal */ }

    let keyCountText = '';
    try {
        const { getProviderApiKeys } = require('../../agents/utils/config');
        const cnt = getProviderApiKeys(provider, cfg).length;
        if (cnt > 0) keyCountText = `  ·  ${cnt} key${cnt > 1 ? 's' : ''}`;
    } catch { /* non-fatal */ }

    const logo = renderVLogoLines();
    const info = [
        chalk.hex('#34D399').bold(`Veril CLI ${VERSION}`),
        c.secondary(`${provider} / ${model}`) + c.muted(keyCountText),
        c.muted(`${mode} mode  ·  ${mcpEnabled} MCP  ·  ${sandbox}`) + tempTag,
        c.muted(formatCwdShort()),
        c.muted('/model  /keys  /help  /skills  /mcp  /cd  /menu  /exit'),
    ];

    console.log();
    for (let i = 0; i < logo.length; i++) {
        console.log('  ' + logo[i] + '    ' + (info[i] || ''));
    }
    console.log();
    console.log('  ' + rule(w - 2));
    console.log();
}

function printUserMessage(text) {
    const innerWidth = Math.max(40, termWidth() - 4);
    const ts = new Date().toLocaleTimeString('id-ID', { hour12: false });

    console.log();
    console.log('  ' + c.secondary.bold('you') + '  ' + c.muted(ts));
    const lines = wrapText(text, innerWidth);
    lines.forEach((l, idx) => {
        if (idx === 0) {
            const m = l.match(/^(\/[a-z0-9_-]+)([\s\S]*)$/i);
            if (m) {
                console.log('  ' + chalk.hex('#3B82F6').bold(m[1]) + c.text(m[2]));
                return;
            }
        }
        console.log('  ' + c.text(l));
    });
}

function printAssistantLabel(_utils, stats = {}) {
    const cfg = loadConfig();
    const model = stats.model || cfg['current-models'] || 'unknown';
    const provider = stats.provider || cfg['current-provider'] || 'unknown';
    const ts = new Date().toLocaleTimeString('id-ID', { hour12: false });

    const left = '  ' + c.accent.bold('veril') + '  ' + c.muted(ts);
    const right = c.muted(`${provider}/${model}`);
    const gap = Math.max(2, termWidth() - stripAnsi(left).length - stripAnsi(right).length);

    console.log();
    console.log(left + ' '.repeat(gap) + right);
    process.stdout.write('  ');
}

function printAssistantChunkEnd(_utils, stats = {}) {
    console.log();
    const regenIcon = chalk.hex('#2DD4BF')('↻');
    if (stats?.totalTokens) {
        console.log('  ' + c.muted(`${formatNumber(stats.totalTokens)} tok  ·  ${stats.recentMessages || 0} msgs  ·  `) + regenIcon);
    } else {
        console.log('  ' + regenIcon);
    }
}

function printAssistantLabelUpdate(labelRow, _utils, stats = {}) {
    if (typeof labelRow !== 'number') return;
    const cfg = loadConfig();
    const model = stats.model || cfg['current-models'] || 'unknown';
    const provider = stats.provider || cfg['current-provider'] || 'unknown';
    const bar = renderTokenBar(stats.totalTokens || stats.used || 0, stats.limit || null);
    const right = c.muted(`${provider}/${model}`) + (bar ? '  ' + bar : '');
    const col = Math.max(1, (process.stdout.columns || 100) - stripAnsi(right).length - 1);
    process.stdout.write(`\x1B7\x1B[${labelRow};${col}H${right}\x1B8`);
}

module.exports = {
    printHeader,
    printUserMessage,
    printAssistantLabel,
    printAssistantChunkEnd,
    printAssistantLabelUpdate,
    renderTokenBar,
};
