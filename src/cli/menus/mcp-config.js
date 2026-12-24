'use strict';

/**
 * Interactive "🔌 Manage MCP servers" menu for the HAN CLI.
 * Shares the same config store as the web UI (src/mcp/config-store.js).
 */
const fs = require('fs');
const readline = require('readline');
const chalk = require('chalk');
const ora = require('ora');

const { showSelect } = require('../ui/select');
const { testServerConfig } = require('../../mcp/manager');
const {
    store, printServerTable, printTestResult, notifyDaemon, claudeDesktopConfigPath,
} = require('../../mcp/cli-helpers');

const dim = s => chalk.dim(s);
const bold = s => chalk.bold(s);
const W = () => Math.min((process.stdout.columns || 100) - 4, 80);

// ─── io helpers ─────────────────────────────────────────────────────────────

function header(subtitle = 'Connect Veril to external tools via Model Context Protocol') {
    const { printScreenHeader } = require('../ui/theme');
    printScreenHeader('MCP Servers', subtitle);
}

function ask(rl, question, def = '') {
    return new Promise(resolve => {
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        rl.resume();
        const suffix = def ? dim(` (${def})`) : '';
        rl.question(chalk.cyan('❯ ') + chalk.white(question) + suffix + ' ', ans => {
            const v = ans.trim();
            resolve(v === '' ? def : v);
        });
    });
}

/** Multi-line input: user types lines, an empty line finishes. Returns null if left empty and `keepDefault`. */
async function askLines(rl, question, defLines = []) {
    console.log(chalk.cyan('❯ ') + chalk.white(question));
    if (defLines.length) {
        console.log(dim('  Current:'));
        defLines.forEach(l => console.log(dim('    ' + l)));
        console.log(dim('  Press Enter on an empty first line to keep current, or type "-" to clear.'));
    } else {
        console.log(dim('  One per line. Empty line to finish.'));
    }
    const lines = [];
    while (true) {
        const l = await new Promise(res => rl.question(dim('  │ '), a => res(a)));
        if (l.trim() === '') break;
        lines.push(l.trim());
    }
    if (!lines.length) return defLines;
    if (lines.length === 1 && lines[0] === '-') return [];
    return lines;
}

function pause(rl) {
    return new Promise(resolve => {
        process.stdout.write(dim('\n  Press Enter to continue…'));
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        rl.resume();
        rl.once('line', () => resolve());
    });
}

async function select(rl, title, message, choices) {
    const res = await showSelect({ rl, title, message, choices, helpers: { dim, bold } });
    return res;
}

async function runTest(cfg) {
    const spinner = ora({ text: dim('Starting server & listing tools… (first npx run can take a while)'), color: 'cyan' }).start();
    try {
        const result = await testServerConfig(cfg, { quiet: true });
        spinner.stop();
        printTestResult(result);
        return result;
    } catch (err) {
        spinner.stop();
        printTestResult({ ok: false, error: err.message, tools: [] });
        return { ok: false };
    }
}

async function afterChange(msg) {
    console.log('\n' + chalk.green('✔ ') + msg);
    const reloaded = await notifyDaemon();
    if (reloaded) console.log(dim('  ↻ Running web daemon reloaded its MCP connections.'));
}

function pickServer(rl, title) {
    const servers = store.listServers();
    if (!servers.length) {
        console.log(dim('  No MCP servers configured yet.'));
        return Promise.resolve(null);
    }
    return select(rl, title, 'Choose a server:', [
        ...servers.map(s => `${s.enabled ? '●' : '○'}  ${s.name}  ${dim('[' + s.transport + ']')}`),
        '← Back',
    ]).then(r => (!r || r.value === '← Back' ? null : servers[r.index]));
}

// ─── form (shared by add & edit) ────────────────────────────────────────────

async function serverForm(rl, initial = {}) {
    const draft = { ...initial };

    const tRes = await select(rl, 'Transport', 'How does HAN talk to this server?', [
        'stdio  — run a local process (npx, uvx, node, python…)',
        'http   — remote Streamable HTTP URL',
        'sse    — remote legacy SSE URL',
    ]);
    if (!tRes) return null;
    draft.transport = ['stdio', 'http', 'sse'][tRes.index];

    if (draft.transport === 'stdio') {
        draft.command = await ask(rl, 'Command:', draft.command || 'npx');
        draft.args = await askLines(rl, 'Arguments:', draft.args || []);
        const envLines = await askLines(rl, 'Environment variables (KEY=VALUE):',
            Object.entries(draft.env || {}).map(([k, v]) => `${k}=${v}`));
        draft.env = envLines.join('\n');
        draft.cwd = await ask(rl, 'Working directory (optional):', draft.cwd || '');
        delete draft.url; delete draft.headers;
    } else {
        draft.url = await ask(rl, 'URL:', draft.url || 'https://');
        const hdrLines = await askLines(rl, 'Headers ("Header: value"):',
            Object.entries(draft.headers || {}).map(([k, v]) => `${k}: ${v}`));
        draft.headers = hdrLines.join('\n');
        delete draft.command; delete draft.args; delete draft.env;
    }

    const rRes = await select(rl, 'Risk level', 'Default risk level for this server\'s tools:', [
        'auto       — guess from tool name (get/list/read… = read)',
        'read       — always allowed, even autonomously',
        'write      — needs approval in autonomous mode',
        'dangerous  — always needs approval',
    ]);
    draft.defaultRiskLevel = rRes ? ['', 'read', 'write', 'dangerous'][rRes.index] : (draft.defaultRiskLevel || '');

    return draft;
}

// ─── actions ────────────────────────────────────────────────────────────────

async function actionList(rl) {
    header('Configured servers');
    printServerTable(store.listServers());
    await pause(rl);
}

async function actionAdd(rl) {
    header('Add a new MCP server');
    const pRes = await select(rl, 'Add server', 'Start from a preset or from scratch:', [
        '✏  Custom (blank)',
        ...store.PRESETS.map(p => `📦 ${p.label}`),
        '← Back',
    ]);
    if (!pRes || pRes.value === '← Back') return;

    const preset = pRes.index > 0 ? store.PRESETS[pRes.index - 1] : null;
    header(preset ? `Preset: ${preset.label}` : 'Custom server');
    if (preset?.hint) console.log(chalk.yellow('  ℹ ' + preset.hint) + '\n');

    let name;
    while (true) {
        name = await ask(rl, 'Server name:', preset?.id || '');
        try {
            store.validateName(name);
            if (store.getServerRaw(name)) { console.log(chalk.red(`  "${name}" already exists.`)); continue; }
            break;
        } catch (e) { console.log(chalk.red('  ' + e.message)); }
    }

    const draft = await serverForm(rl, preset ? { ...preset.config } : {});
    if (!draft) return;

    let normalized;
    try {
        normalized = store.normalizeServer(draft);
    } catch (err) {
        console.log(chalk.red('\n  ✖ ' + err.message));
        await pause(rl);
        return;
    }

    const next = await select(rl, 'Save', `Server "${name}" is ready. What next?`, [
        '🧪 Test connection, then save',
        '💾 Save without testing',
        '✖  Discard',
    ]);
    if (!next || next.index === 2) return;

    if (next.index === 0) {
        console.log();
        const r = await runTest(normalized);
        if (!r.ok) {
            const keep = await select(rl, 'Test failed', 'Save anyway?', ['💾 Save (disabled)', '💾 Save (enabled)', '✖  Discard']);
            if (!keep || keep.index === 2) return;
            draft.enabled = keep.index === 1;
        }
    }

    store.upsertServer(name, draft, { createOnly: true });
    await afterChange(`MCP server "${name}" saved.`);
    await pause(rl);
}

async function actionEdit(rl) {
    header('Edit server');
    const s = await pickServer(rl, 'Edit server');
    if (!s) return;
    const raw = store.getServerRaw(s.name);

    header(`Edit "${s.name}"`);
    printServerTable([s]);
    console.log();

    const newName = await ask(rl, 'Name:', s.name);
    // Start from the masked public view: unchanged "••••" values keep the stored secret on save.
    const draft = await serverForm(rl, { ...raw, env: s.env, headers: s.headers, transport: s.transport });
    if (!draft) return;
    draft.enabled = raw.enabled !== false;

    try {
        store.upsertServer(newName, draft, { originalName: s.name });
    } catch (err) {
        console.log(chalk.red('\n  ✖ ' + err.message));
        await pause(rl);
        return;
    }
    await afterChange(`MCP server "${newName}" updated.`);

    const t = await select(rl, 'Test', 'Test the new configuration now?', ['🧪 Yes', '← No']);
    if (t && t.index === 0) {
        console.log();
        await runTest(store.getServerRaw(newName));
    }
    await pause(rl);
}

async function actionToggle(rl) {
    while (true) {
        header('Enable / disable servers');
        const servers = store.listServers();
        if (!servers.length) { console.log(dim('  No MCP servers configured yet.')); await pause(rl); return; }
        const r = await select(rl, '⏻  Enable / Disable', 'Pick a server to toggle. "← Done" when finished.', [
            ...servers.map(s => `[${s.enabled ? chalk.green('✔ enabled ') : chalk.dim('○ disabled')}]  ${s.name}`),
            '← Done',
        ]);
        if (!r || r.value === '← Done') return;
        const s = servers[r.index];
        store.setEnabled(s.name, !s.enabled);
        await afterChange(`"${s.name}" is now ${!s.enabled ? 'enabled' : 'disabled'}.`);
    }
}

async function actionTest(rl) {
    header('Test connection');
    const s = await pickServer(rl, 'Test connection');
    if (!s) return;
    header(`Testing "${s.name}"`);
    await runTest(store.getServerRaw(s.name));
    await pause(rl);
}

async function actionTestAll(rl) {
    header('Test all enabled servers');
    const servers = store.listServers().filter(s => s.enabled);
    if (!servers.length) { console.log(dim('  No enabled servers.')); await pause(rl); return; }
    for (const s of servers) {
        console.log('\n' + chalk.bold.white(s.name));
        await runTest(store.getServerRaw(s.name));
    }
    await pause(rl);
}

async function actionImport(rl) {
    header('Import from JSON');
    const claudePath = claudeDesktopConfigPath();
    const hasClaude = fs.existsSync(claudePath);

    const r = await select(rl, 'Import', 'Where do you want to import from?', [
        `📄 A JSON file (Claude Desktop / Cursor / VS Code format)`,
        hasClaude ? `🟠 Claude Desktop config (${claudePath})` : dim('🟠 Claude Desktop config (not found)'),
        '← Back',
    ]);
    if (!r || r.index === 2) return;

    let file = claudePath;
    if (r.index === 0) {
        file = (await ask(rl, 'Path to JSON file:')).replace(/^"|"$/g, '');
    } else if (!hasClaude) {
        console.log(chalk.red('  Claude Desktop config not found.'));
        await pause(rl);
        return;
    }

    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
        console.log(chalk.red('  ✖ ' + e.message));
        await pause(rl);
        return;
    }

    const ow = await select(rl, 'Conflicts', 'If a server with the same name exists:', ['↷ Skip it', '✎ Overwrite it']);
    try {
        const res = store.importServers(text, { overwrite: ow?.index === 1 });
        console.log();
        if (res.added.length) console.log(chalk.green('  ✔ Added: ') + res.added.join(', '));
        if (res.updated.length) console.log(chalk.green('  ✔ Updated: ') + res.updated.join(', '));
        if (res.skipped.length) console.log(chalk.yellow('  ↷ Skipped: ') + res.skipped.join(', '));
        for (const e of res.errors) console.log(chalk.red(`  ✖ ${e.name}: ${e.error}`));
        if (res.added.length || res.updated.length) await afterChange('Import complete.');
    } catch (err) {
        console.log(chalk.red('  ✖ ' + err.message));
    }
    await pause(rl);
}

async function actionRemove(rl) {
    header('Remove server');
    const s = await pickServer(rl, 'Remove server');
    if (!s) return;
    const c = await select(rl, '⚠  Confirm', `Remove MCP server "${s.name}"?`, ['Yes, remove', 'No, cancel']);
    if (!c || c.index !== 0) return;
    store.removeServer(s.name);
    await afterChange(`"${s.name}" removed.`);
    await pause(rl);
}

// ─── main menu ──────────────────────────────────────────────────────────────

async function mcpMenu() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

    while (true) {
        header();
        printServerTable(store.listServers());
        console.log();

        const total = store.listServers().length;
        const r = await select(rl, '🔌  MCP Servers', 'What would you like to do?', [
            `📋  List servers ${dim(`(${total})`)}`,
            '＋  Add server',
            '✏   Edit server',
            '⏻   Enable / disable',
            '🧪  Test connection',
            '🧪  Test all enabled',
            '🔐  OAuth Integrations (Gmail, Canva, Figma, Notion…)',
            '📥  Import JSON (Claude Desktop, Cursor…)',
            '🗑   Remove server',
            '← Back to main menu',
        ]);

        if (!r || r.index === 9) break;
        try {
            switch (r.index) {
                case 0: await actionList(rl); break;
                case 1: await actionAdd(rl); break;
                case 2: await actionEdit(rl); break;
                case 3: await actionToggle(rl); break;
                case 4: await actionTest(rl); break;
                case 5: await actionTestAll(rl); break;
                case 6: {
                    const { menuOAuthIntegrations } = require('./autonomous-config');
                    await menuOAuthIntegrations(rl);
                    break;
                }
                case 7: await actionImport(rl); break;
                case 8: await actionRemove(rl); break;
            }
        } catch (err) {
            console.log(chalk.red('\n  ✖ ' + err.message));
            await pause(rl);
        }
    }

    rl.close();
    delete require.cache[require.resolve('../index')];
    require('../menu');
}

module.exports = { mcpMenu };
