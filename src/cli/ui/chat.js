const readline = require('readline');
const chalk    = require('chalk');
const ora      = require('ora');
const { streamModelResponse, historyManager, newConversation, recordTurn, restoreLastCliSession } = require('../../agents/response');
const { runAgentLoop } = require('../../agents/loop');
const { defaultRegistry } = require('../../agents/tools/registry');
const { registerBuiltinTools } = require('../../agents/tools/builtins');
const { switchWorkspace } = require('../../agents/tools/project-tools');
const { mcpManager } = require('../../mcp/manager');
const { runEmailTriage } = require('../../autonomous/email-triage');
const { skillService } = require('../../skills/skill-service');
const { showSelect } = require('./select');
const { readLineWithSlashAutocomplete } = require('./prompt');

const width = () => process.stdout.columns || 80;
const line  = (char = '─') => char.repeat(width());
const dim   = (s) => chalk.dim(s);
const bold  = (s) => chalk.bold(s);
const utils = { width, line, dim, bold };

const {
    printHeader,
    printUserMessage,
    printAssistantLabel,
    printAssistantChunkEnd,
} = require('./headers');

const {
    printDivider,
    getPromptPrefix,
    printError,
    wrapText,
} = require('./utils');

const { StreamPrinter } = require('./renderer');
const {
    saveConfig,
    loadConfig,
    VALID_PROVIDERS,
    normalizeApiKeys,
    parseApiKeysInput,
    getProviderApiKeys,
} = require('../../agents/utils/config');
const { getProvidersSummary, clearCooldown } = require('../../agents/utils/failover');

const USER_ID = 'default-user';
const TEMP_USER_ID = 'cli-temporary';
let temporaryMode = false;
const activeUserId = () => (temporaryMode ? TEMP_USER_ID : USER_ID);

// ── Slash commands ───────────────────────────────────────────────────────────
// Perintah kontrol diawali "/" supaya kata biasa seperti "exit" atau "sandbox"
// tetap bisa dibicarakan dengan model.
const COMMANDS = [
    ['/model',     'switch AI model / provider interactively (or /model <name>)'],
    ['/keys',      'manage stacked API keys (/keys add|remove|reset)'],
    ['/help',      'show commands and available /skill shortcuts'],
    ['/skills',    'list all skills (or type / to see them)'],
    ['/agent',     'toggle AGENT mode (tool calling + MCP servers) on/off'],
    ['/mcp',       'show MCP server status  (/mcp reload to reconnect from config)'],
    ['/tools',     'list tools available to the agent'],
    ['/email',     'scan unread Gmail, filter important vs noise, and notify Telegram/Discord'],
    ['/sandbox',   'toggle sandbox mode (preview shell commands before running)'],
    ['/temporary', 'toggle incognito mode (temporary session, chats are not saved)'],
    ['/cd',        'switch active workspace directory (/cd <path or project name>)'],
    ['/briefing',  'show Morning Briefing per project (changed, pending, next steps)'],
    ['/regen',     '↻ regenerate the last answer (also type ↻)'],
    ['/clear',     'start a fresh conversation'],
    ['/menu',      'return to main CLI menu (also /back)'],
    ['/exit',      'quit (also /quit)'],
];

function printSkillSlashList(filterPrefix = '') {
    const skills = skillService.listSkills().filter(s => s.valid);
    const q = String(filterPrefix || '').toLowerCase();
    const filtered = q ? skills.filter(s => s.name.toLowerCase().includes(q)) : skills;
    console.log();
    console.log('  ' + chalk.hex('#E6EAF0').bold('Skills (type /<name> <prompt> to activate & run)'));
    if (!filtered.length) {
        console.log('  ' + chalk.hex('#727C8C')(q ? `No skills matching "/${q}".` : 'No valid skills installed.'));
    } else {
        for (const s of filtered) {
            const st = s.active ? chalk.hex('#34D399')('●') : chalk.hex('#727C8C')('○');
            console.log(`  ${st} ${chalk.hex('#2DD4BF')(('/' + s.name).padEnd(22))} ${chalk.hex('#A0A8B5')((s.description || '').slice(0, 60))}`);
        }
    }
    console.log();
}

// ── Agent mode (native tool calling + MCP) ──────────────────────────────────────────────────────
let agentReady = false;
const isAgentMode = () => loadConfig()['agent-mode'] !== false;

async function ensureAgentReady() {
    if (agentReady) return;
    registerBuiltinTools(defaultRegistry);
    mcpManager.quiet = true; // keep MCP server stderr out of the chat UI
    const spinner = ora({ text: chalk.dim('Connecting MCP servers…'), color: 'cyan' }).start();
    const results = await mcpManager.connectAllFromConfig();
    spinner.stop();
    agentReady = true;
    printMcpStatus(results.length === 0);
}

function printMcpStatus(quietIfEmpty = false) {
    const servers = mcpManager.getOverview();
    if (!servers.length) {
        if (!quietIfEmpty) console.log(dim('\n  No MCP servers configured. Open "Manage MCP servers" from the main menu or run `start-han mcp add`.'));
        return;
    }
    console.log('\n  ' + chalk.hex('#E6EAF0').bold('MCP Servers'));
    for (const s of servers) {
        const st = s.status === 'connected' ? chalk.hex('#34D399')('connected')
            : s.status === 'auth_required' ? chalk.hex('#FBBF24')('auth required')
            : s.status === 'error' ? chalk.hex('#F87171')('error')
            : dim(s.status);
        console.log(`  ${chalk.hex('#A0A8B5')(s.name.padEnd(20))} ${st}${s.toolCount ? dim(`  · ${s.toolCount} tools`) : ''}`);
        if (s.error) console.log('    ' + chalk.hex('#F87171')(s.error.split('\n')[0]));
    }
}

function printTools() {
    const tools = defaultRegistry.list();
    console.log('\n  ' + chalk.hex('#E6EAF0').bold(`Tools (${tools.length})`));
    for (const t of tools) {
        const risk = t.riskLevel === 'read' ? chalk.hex('#34D399')(t.riskLevel) : chalk.hex('#FBBF24')(t.riskLevel);
        console.log(`  ${chalk.hex('#2DD4BF')(t.name.padEnd(38))} ${risk.padEnd(16)} ${dim(t.source)}`);
    }
}

function shortArgs(args) {
    const s = JSON.stringify(args || {});
    return s.length > 140 ? s.slice(0, 140) + '…' : s;
}

function printHelp() {
    console.log();
    console.log('  ' + chalk.hex('#E6EAF0').bold('Commands'));
    for (const [cmd, desc] of COMMANDS) {
        console.log('  ' + chalk.hex('#2DD4BF')(cmd.padEnd(13)) + chalk.hex('#727C8C')(desc));
    }
    printSkillSlashList();
}

function toggleSandbox() {
    const next = !loadConfig().sandbox;
    saveConfig({ sandbox: next });
    console.log('\n  ' + (next ? chalk.hex('#FBBF24')('● sandbox enabled') : chalk.hex('#727C8C')('○ sandbox disabled')));
}

function cliProviderBadge(provider) {
    const p = String(provider || '').toLowerCase();
    if (p === 'gemini') return chalk.hex('#60A5FA')('✦ Gemini');
    if (p === 'claude') return chalk.hex('#E07A48')('✴ Claude');
    if (p === 'openai') return chalk.hex('#34D399')('◎ OpenAI');
    return chalk.white(p);
}

function askSimpleLine(rl, promptText) {
    return new Promise((resolve) => {
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        process.stdout.write(promptText);
        rl.resume();
        rl.once('line', (ans) => resolve(String(ans || '').trim()));
    });
}

async function interactiveSwitchModel(rl, rawArgs = '') {
    const summary = getProvidersSummary();
    const parts = String(rawArgs || '').trim().split(/\s+/).filter(Boolean);

    // Direct switch: `/model gemini gemini-2.5-pro` or `/model claude-sonnet-4-5`
    if (parts.length > 0) {
        let targetProvider = null;
        let targetModel = null;
        if (VALID_PROVIDERS.includes(parts[0].toLowerCase())) {
            targetProvider = parts[0].toLowerCase();
            targetModel = parts.slice(1).join(' ').trim();
            if (!targetModel) {
                const pInfo = summary.providers.find(p => p.provider === targetProvider);
                targetModel = pInfo?.model || pInfo?.defaultModel || '';
            }
        } else {
            const q = parts.join(' ').toLowerCase();
            const match = summary.catalog.find(
                m => m.id.toLowerCase() === q || m.label.toLowerCase() === q || m.id.toLowerCase().includes(q)
            );
            if (match) {
                targetProvider = match.provider;
                targetModel = match.id;
            } else {
                targetProvider = summary.currentProvider || 'gemini';
                targetModel = parts.join(' ').trim();
            }
        }
        const cur = loadConfig();
        const nextModels = { ...(cur.providerModels || {}), [targetProvider]: targetModel };
        saveConfig({ 'current-provider': targetProvider, 'current-models': targetModel, providerModels: nextModels });
        printHeader(utils, { temporary: temporaryMode });
        console.log('  ' + chalk.hex('#34D399')('✓') + ` Switched model → ${cliProviderBadge(targetProvider)} ${chalk.hex('#E6EAF0').bold(targetModel)}\n`);
        return;
    }

    // Interactive picker matching the Web Model Switcher
    const choices = summary.catalog.map(m => {
        const mark = m.isActive ? chalk.hex('#34D399')('✓ ') : '  ';
        const keyInfo = m.cooldownRemainingSec > 0 && m.readyKeyCount === 0
            ? chalk.hex('#FBBF24')(`[cooldown ${m.cooldownRemainingSec}s]`)
            : (m.configured
                ? chalk.hex('#727C8C')(`[${m.readyKeyCount}/${m.keyCount || 1} key${(m.keyCount || 1) > 1 ? 's' : ''}]`)
                : chalk.hex('#727C8C')('[no key]'));
        const tier = m.tier ? chalk.hex('#727C8C')(`(${m.tier})`) : '';
        return `${mark}${cliProviderBadge(m.provider)}  ${m.label} ${tier} ${keyInfo}`;
    });
    choices.push('  ✏  Custom model name…');
    choices.push('  ← Cancel');

    const picked = await showSelect({
        rl,
        title: 'Switch Model',
        message: `Active: ${summary.currentProvider || 'none'} / ${summary.currentModel || 'none'}  ·  Auto-Failover: ${summary.autoFailover ? 'ON' : 'OFF'}`,
        choices,
    });

    if (!picked || picked.index === choices.length - 1) return;

    let provider;
    let modelId;

    if (picked.index === choices.length - 2) {
        const pPick = await showSelect({
            rl,
            title: 'Custom Model — Choose Provider',
            choices: [...VALID_PROVIDERS.map(p => cliProviderBadge(p)), '← Cancel'],
        });
        if (!pPick || pPick.index >= VALID_PROVIDERS.length) return;
        provider = VALID_PROVIDERS[pPick.index];
        modelId = await askSimpleLine(rl, '  ' + chalk.hex('#2DD4BF')('Model name › '));
        if (!modelId) return;
    } else {
        const chosen = summary.catalog[picked.index];
        provider = chosen.provider;
        modelId = chosen.id;
    }

    const cur = loadConfig();
    const nextModels = { ...(cur.providerModels || {}), [provider]: modelId };
    saveConfig({ 'current-provider': provider, 'current-models': modelId, providerModels: nextModels });
    printHeader(utils, { temporary: temporaryMode });
    const keysCount = getProviderApiKeys(provider, loadConfig()).length;
    console.log('  ' + chalk.hex('#34D399')('✓') + ` Switched model → ${cliProviderBadge(provider)} ${chalk.hex('#E6EAF0').bold(modelId)}`);
    if (keysCount === 0 && !(provider === 'openai' && cur['openai-base-url'])) {
        console.log('  ' + chalk.hex('#FBBF24')('⚠') + dim(` No API key set for ${provider}. Add one with: /keys add ${provider} <api-key>`));
    }
    console.log();
}

function handleKeysCommand(rawArgs = '') {
    const parts = String(rawArgs || '').trim().split(/\s+/).filter(Boolean);
    const sub = (parts[0] || '').toLowerCase();

    if (sub === 'add') {
        const provider = (parts[1] || '').toLowerCase();
        const rawKeyInput = parts.slice(2).join(' ').trim();
        if (!VALID_PROVIDERS.includes(provider) || !rawKeyInput) {
            console.log('\n  ' + dim('Usage: /keys add <gemini|claude|openai> <token1> [token2,...]\n'));
            return;
        }
        const incoming = parseApiKeysInput(rawKeyInput.replace(/\s+/g, ','));
        const cur = getProviderApiKeys(provider);
        const merged = normalizeApiKeys([...cur, ...incoming]);
        saveConfig({ [`${provider}-api-key`]: merged });
        console.log('\n  ' + chalk.hex('#34D399')('✓') + ` Added key(s) to ${provider} pool (total: ${merged.length} key${merged.length > 1 ? 's' : ''}).\n`);
        return;
    }

    if (sub === 'remove' || sub === 'rm' || sub === 'del') {
        const provider = (parts[1] || '').toLowerCase();
        const num = Number(parts[2]);
        if (!VALID_PROVIDERS.includes(provider) || !Number.isInteger(num) || num < 1) {
            console.log('\n  ' + dim('Usage: /keys remove <gemini|claude|openai> <key-number>\n'));
            return;
        }
        const cur = getProviderApiKeys(provider);
        if (num > cur.length) {
            printError(`${provider} only has ${cur.length} key(s).`);
            return;
        }
        cur.splice(num - 1, 1);
        saveConfig({ [`${provider}-api-key`]: cur });
        clearCooldown(provider);
        console.log('\n  ' + chalk.hex('#34D399')('✓') + ` Removed key #${num} from ${provider} (remaining: ${cur.length}).\n`);
        return;
    }

    if (sub === 'reset' || sub === 'uncooldown') {
        clearCooldown();
        console.log('\n  ' + chalk.hex('#34D399')('✓') + ' Cleared all token & provider cooldowns.\n');
        return;
    }

    // Default: list all providers' key pools
    const summary = getProvidersSummary();
    console.log();
    console.log('  ' + chalk.hex('#E6EAF0').bold('API Key Pools') + dim(`  ·  Auto-Failover: ${summary.autoFailover ? 'ON' : 'OFF'}`));
    for (const p of summary.providers) {
        const curTag = p.isCurrent ? chalk.hex('#2DD4BF')(' (active)') : '';
        console.log(`  ${cliProviderBadge(p.provider)}${curTag}  ${dim(`model: ${p.model || p.defaultModel}`)}`);
        if (!p.keys.length) {
            console.log('    ' + dim('— no keys configured'));
        } else {
            for (const k of p.keys) {
                const st = k.cooldownRemainingSec > 0
                    ? chalk.hex('#FBBF24')(`cooldown ${k.cooldownRemainingSec}s`)
                    : chalk.hex('#34D399')('ready');
                console.log(`    ${dim(`#${k.index + 1}`)}  ${chalk.hex('#E6EAF0')(k.masked)}  ${st}`);
            }
        }
    }
    console.log();
    console.log('  ' + dim('Commands: /keys add <provider> <token>  ·  /keys remove <provider> <#>  ·  /keys reset'));
    console.log();
}

/** @returns {Promise<'exit'|true|false>} true = perintah dikenali dan sudah ditangani */
async function handleCommand(text, rl = null) {
    const [cmd, arg] = text.toLowerCase().split(/\s+/);
    const restText = text.replace(/^\/\S+\s*/, '').trim();

    switch (cmd) {
        case '/model':
        case '/models':
            await interactiveSwitchModel(rl, restText);
            return true;
        case '/keys':
        case '/apikeys':
            handleKeysCommand(restText);
            return true;
        case '/':
        case '/skills':
            printSkillSlashList();
            return true;
        case '/exit':
        case '/quit':
            return 'exit';
        case '/menu':
        case '/back':
            return 'menu';
        case '/help':
            printHelp();
            return true;
        case '/agent': {
            const next = !isAgentMode();
            saveConfig({ 'agent-mode': next });
            console.log('\n' + chalk.bgHex(next ? '#1a3a5c' : '#4a1a1a').white(` 🤖 AGENT MODE ${next ? 'ON — tools & MCP enabled' : 'OFF — plain chat'} `));
            if (next) await ensureAgentReady();
            return true;
        }
        case '/mcp':
            if (arg === 'reload') {
                agentReady = false;
                await ensureAgentReady();
            } else {
                if (!agentReady) await ensureAgentReady(); else printMcpStatus();
            }
            return true;
        case '/tools':
            if (!agentReady) await ensureAgentReady();
            printTools();
            return true;
        case '/email': {
            const spinner = ora({ text: chalk.dim('Scanning Gmail & filtering with AI…'), color: 'cyan' }).start();
            try {
                const res = await runEmailTriage();
                spinner.stop();
                console.log('\n' + chalk.green(`  ✔ Email scan: ${res.checked} checked, ${res.newEmails} new, ${res.importantCount} important notified, ${res.ignoredCount} ignored.`));
                for (const it of (res.items || [])) {
                    const tag = it.isImportant ? chalk.green(`[${it.priority.toUpperCase()}]`) : dim('[IGNORED]');
                    console.log(`    ${tag} ${bold(it.subject)} — ${dim(it.summary)}`);
                }
            } catch (err) {
                spinner.stop();
                printError(err.userMessage || err.message);
            }
            return true;
        }
        case '/sandbox':
            toggleSandbox();
            return true;
        case '/temporary':
        case '/incognito': {
            const next = arg === 'on' ? true : (arg === 'off' ? false : !temporaryMode);
            temporaryMode = next;
            newConversation(TEMP_USER_ID);
            printHeader(utils, { temporary: temporaryMode });
            if (temporaryMode) {
                console.log('  ' + chalk.bgHex('#312e81').white(' INCOGNITO ') + ' ' + chalk.hex('#A78BFA')("Temporary session — chats aren't saved."));
            } else {
                console.log('  ' + chalk.hex('#727C8C')('○ Incognito mode disabled — temporary session cleared.'));
            }
            return true;
        }
        case '/cd':
        case '/workspace': {
            const target = text.replace(/^\/\S+\s*/, '').trim();
            if (!target) {
                console.log('\n  ' + chalk.hex('#2DD4BF')('Workspace:') + ' ' + chalk.hex('#E6EAF0')(process.cwd()));
                console.log('  ' + dim('Usage: /cd <path or project name>'));
                return true;
            }
            try {
                const res = switchWorkspace(target);
                printHeader(utils, { temporary: temporaryMode });
                console.log('  ' + chalk.hex('#34D399')('✓') + ' ' + chalk.hex('#E6EAF0')(`Switched workspace → ${res.currentWorkspace}`));
                if (res.stack?.length) console.log('    ' + dim(`Stack: ${res.stack.join(', ')}`));
            } catch (err) {
                printError(err.message);
            }
            return true;
        }
        case '/briefing': {
            const { generateAllMorningBriefings } = require('../../projects/morning-briefing');
            const hours = Number(arg) || 24;
            const res = generateAllMorningBriefings({ sinceHours: hours });
            console.log('\n' + res.markdown + '\n');
            return true;
        }
        case '/regen':
        case '/retry':
            return 'regen';
        case '/clear':
            newConversation(activeUserId());
            printHeader(utils, { temporary: temporaryMode });
            console.log(dim(temporaryMode ? '  Started a new temporary session.\n' : '  Started a new conversation.\n'));
            return true;
        default:
            // Check if `/<skill-name> [prompt]` matches an installed skill
            try {
                const skillMatch = skillService.resolveSkillSlashCommand(text);
                if (skillMatch) return { skillMatch };
            } catch (err) {
                printError(err.message);
                return true;
            }

            // Token tunggal berbentuk "/kata" -> tampilkan skill yang mirip jika ada
            if (/^\/[a-z0-9_-]+$/i.test(text.trim())) {
                const prefix = text.trim().slice(1);
                const matches = skillService.listSkills().filter(s => s.valid && s.name.includes(prefix.toLowerCase()));
                if (matches.length) {
                    printSkillSlashList(prefix);
                } else {
                    console.log(chalk.yellow(`\n  Unknown command or skill ${cmd}. Type / or /help for the list.\n`));
                }
                return true;
            }
            return false;
    }
}

function printHistory() {
    // Arsip lengkap, termasuk pesan yang sudah keluar dari jendela konteks
    const messages = historyManager.getFull(USER_ID);
    if (!messages || messages.length === 0) return;

    const termWidth  = width();
    const innerWidth = termWidth - 4;

    console.log();
    console.log(
        chalk.bgHex('#1a3a5c').white(' 📂  Loaded conversation, showing history ') +
        dim(`  ${messages.length} message${messages.length === 1 ? '' : 's'}`)
    );
    console.log(dim('─'.repeat(Math.min(termWidth - 2, 74))));
    console.log();

    for (const msg of messages) {
        const ts = msg.ts ? new Date(msg.ts).toLocaleTimeString() : '';

        if (msg.role === 'user') {
            console.log(
                chalk.bgHex('#1e1e2e').white(' You ') +
                '  ' +
                dim(ts)
            );
            console.log(dim('│'));
            const lines = wrapText(msg.content, innerWidth);
            lines.forEach(l => console.log(dim('│ ') + chalk.white(l)));
            console.log(dim('│'));

        } else if (msg.role === 'assistant') {
            console.log();
            console.log(chalk.bgHex('#0f4c75').white(' Assistant ') + '  ' + dim(ts));
            console.log(dim('│'));

            const printer = new StreamPrinter(utils);
            process.stdout.write(dim('│ '));
            printer.write(msg.content);
            printer.flush();
            console.log();
            console.log(dim('│'));
            console.log();
        }
    }

    console.log(dim('─'.repeat(Math.min(termWidth - 2, 74))));
    console.log(dim('  ↑ End of history, continue below'));
    console.log();
}


async function main() {
    const shouldResume = process.argv.includes('--resume') || process.env.VERIL_RESUME === '1';
    delete process.env.VERIL_RESUME;
    if (shouldResume && historyManager.getFull(USER_ID).length === 0) {
        restoreLastCliSession(USER_ID);
    }

    printHeader(utils);
    printHistory();

    if (isAgentMode()) {
        console.log(dim('  agent mode active · tools & MCP enabled · /agent to toggle · /help for commands'));
        await ensureAgentReady();
    }

    const rl = readline.createInterface({
        input:    process.stdin,
        output:   process.stdout,
        terminal: false,
    });

    const getSlashSuggestions = () => {
        const skills = skillService.listSkills()
            .filter(s => s.valid)
            .map(s => ({
                cmd: '/' + s.name,
                desc: s.description || '',
                kind: 'skill',
                active: Boolean(s.active),
                badge: s.isLegacy
                    ? (s.active ? 'Auto (root)' : 'Disabled')
                    : (s.active ? 'Always on' : `Slash /${s.name}`),
            }));
        const cmds = COMMANDS.map(([cmd, desc]) => ({
            cmd,
            desc,
            kind: 'command',
            badge: 'cmd',
        }));
        return [...skills, ...cmds];
    };

    const ask = () => readLineWithSlashAutocomplete({
        rl,
        prefix: getPromptPrefix({ temporary: temporaryMode }),
        getSuggestions: getSlashSuggestions,
    });

    while (true) {
        const input = await ask();
        let text = input.trim();
        if (!text) continue;

        let effectiveInput = input;
        let slashSkill = null;
        let isRegen = (text === '↻');

        if (!isRegen && text.startsWith('/')) {
            const handled = await handleCommand(text, rl);
            if (handled === 'exit') {
                await mcpManager.disconnectAll();
                console.log('\n' + dim('Goodbye.\n'));
                rl.close();
                break;
            }
            if (handled === 'menu') {
                rl.close();
                if (process.stdin.isTTY) process.stdin.setRawMode(false);
                delete require.cache[require.resolve('../menu')];
                require('../menu');
                break;
            }
            if (handled === 'regen') {
                isRegen = true;
            } else if (handled && typeof handled === 'object' && handled.skillMatch) {
                slashSkill = handled.skillMatch;
                console.log('  ' + chalk.hex('#3B82F6').bold('◆') + ' ' + chalk.hex('#3B82F6').bold(`Skill loaded: /${slashSkill.skillName}`));
            } else if (handled) {
                continue;
            }
        }

        if (isRegen) {
            const uid = activeUserId();
            const popped = historyManager.popLastTurn(uid);
            if (!popped || !popped.prompt) {
                console.log('  ' + chalk.hex('#727C8C')('No previous answer to regenerate.'));
                continue;
            }
            effectiveInput = popped.prompt;
            text = effectiveInput.trim();
            console.log('  ' + chalk.hex('#2DD4BF')('↻'));
            if (text.startsWith('/')) {
                try {
                    const sm = skillService.resolveSkillSlashCommand(text);
                    if (sm) {
                        slashSkill = sm;
                        console.log('  ' + chalk.hex('#3B82F6').bold('◆') + ' ' + chalk.hex('#3B82F6').bold(`Skill loaded: /${slashSkill.skillName}`));
                    }
                } catch { /* ignore */ }
            }
        } else {
            printUserMessage(effectiveInput, utils);
        }
        printDivider(utils);

        if (isAgentMode() || slashSkill) {
            await agentTurn(rl, effectiveInput, slashSkill);
            printDivider(utils);
            continue;
        }

        const spinner  = ora({ text: chalk.dim('Thinking…'), color: 'cyan', spinner: 'dots' }).start();
        let firstChunk = true;
        const printer  = new StreamPrinter(utils);

        try {
            const uid = activeUserId();
            const onFailover = (ev) => {
                spinner.stop();
                if (ev.type === 'token') {
                    console.log('  ' + chalk.hex('#FBBF24')('↻') + dim(` Rate limit on ${ev.fromProvider} key #${ev.fromKeyIndex + 1} → rotating to key #${ev.toKeyIndex + 1}`));
                } else {
                    console.log('  ' + chalk.hex('#FBBF24')('⇄') + dim(` All ${ev.fromProvider} keys exhausted → switching to ${ev.toProvider} (${ev.toModel})`));
                }
                spinner.start(chalk.dim('Thinking…'));
            };
            for await (const chunk of streamModelResponse(uid, effectiveInput, { temporary: temporaryMode, onFailover })) {
                if (firstChunk) {
                    spinner.stop();
                    printAssistantLabel(utils);
                    firstChunk = false;
                }
                printer.write(chunk);
            }

            printer.flush();
            const stats = historyManager.stats(uid);
            printAssistantChunkEnd(utils, stats);

        } catch (err) {
            spinner.stop();
            printError(err.message || String(err));
        }

        printDivider(utils);
    }
}

async function agentTurn(rl, input, slashSkill = null) {
    await ensureAgentReady();
    const spinner = ora({ text: chalk.dim('Thinking…  (Ctrl+C to stop)'), color: 'cyan', spinner: 'dots' }).start();
    let allowAll = false;
    const abortController = new AbortController();

    const onSigint = () => {
        if (!abortController.signal.aborted) {
            abortController.abort();
            spinner.stop();
            console.log('\n  ' + chalk.hex('#FBBF24')('■') + dim(' Stopping current turn…'));
        }
    };
    process.on('SIGINT', onSigint);

    const confirm = async ({ name, args, risk }) => {
        if (abortController.signal.aborted) return false;
        if (allowAll) return true;
        spinner.stop();
        const res = await showSelect({
            rl,
            title: `⚠  ${risk.toUpperCase()} action`,
            message: `Veril wants to run "${name}"\n\n${JSON.stringify(args || {}, null, 2).slice(0, 600)}`,
            choices: ['✔  Allow', '✔  Allow all for this message', '✖  Deny'],
            helpers: { dim, bold },
        });
        spinner.start(chalk.dim('Working…  (Ctrl+C to stop)'));
        if (res?.index === 1) allowAll = true;
        return res?.index === 0 || res?.index === 1;
    };

    let streamedLabelShown = false;
    let streamedStep = null;
    const streamPrinter = new StreamPrinter(utils);

    try {
        const uid = activeUserId();
        const result = await runAgentLoop({
            goal: slashSkill ? slashSkill.userPrompt : input,
            history: historyManager.getForPrompt(uid),
            source: temporaryMode ? 'cli-interactive-incognito' : 'cli-interactive',
            autonomous: false,
            signal: abortController.signal,
            confirm,
            systemExtra: slashSkill ? slashSkill.systemExtra : '',
            preloadedSkillNames: slashSkill ? [slashSkill.skillName] : [],
            onTextDelta: ({ delta, step }) => {
                if (!delta) return;
                if (!streamedLabelShown || streamedStep !== step) {
                    spinner.stop();
                    if (streamedLabelShown) {
                        streamPrinter.flush();
                        console.log();
                    }
                    printAssistantLabel(utils);
                    streamedLabelShown = true;
                    streamedStep = step;
                }
                streamPrinter.write(delta);
            },
            onToolCall: (tc) => {
                spinner.stop();
                if (streamedLabelShown) {
                    streamPrinter.flush();
                    console.log();
                    streamedLabelShown = false;
                }
                console.log('  ' + chalk.hex('#2DD4BF')('●') + ' ' + chalk.hex('#E6EAF0')(tc.name) + ' ' + dim(shortArgs(tc.args)));
                spinner.start(chalk.dim(`Running ${tc.name}…`));
            },
            onToolResult: (tc, r) => {
                spinner.stop();
                if (r.ok) {
                    console.log('    ' + chalk.hex('#34D399')('✓') + ' ' + dim(`completed (${r.durationMs ?? 0}ms)`));
                    if (tc.name === 'switch_workspace') {
                        printHeader(utils, { temporary: temporaryMode, clear: true });
                    }
                } else if (r.declined) console.log('    ' + chalk.hex('#FBBF24')('↷') + ' ' + dim('declined by user'));
                else console.log('    ' + chalk.hex('#F87171')('✗') + ' ' + chalk.hex('#F87171')(String(r.error || 'failed').split('\n')[0]));
                spinner.start(chalk.dim('Thinking…  (Ctrl+C to stop)'));
            },
        });
        spinner.stop();
        if (result.aborted) {
            if (streamedLabelShown) {
                streamPrinter.flush();
                console.log();
            }
            console.log('  ' + chalk.hex('#FBBF24')('■ Stopped by user.\n'));
            return;
        }
        if ((result.failovers || []).length > 0) {
            for (const ev of result.failovers) {
                if (ev.type === 'token') {
                    console.log('  ' + chalk.hex('#FBBF24')('↻') + dim(` Token rotated (${ev.fromProvider}): key #${(ev.fromKeyIndex ?? 0) + 1} → #${(ev.toKeyIndex ?? 0) + 1}`));
                } else {
                    console.log('  ' + chalk.hex('#FBBF24')('⇄') + dim(` Provider failover: ${ev.fromProvider} → ${ev.toProvider} (${ev.toModel})`));
                }
            }
        }
        if (streamedLabelShown) {
            streamPrinter.flush();
        } else {
            printAssistantLabel(utils, { provider: result.provider, model: result.model });
            const printer = new StreamPrinter(utils);
            printer.write(result.response || '(no text response)');
            printer.flush();
        }
        recordTurn(uid, input, result.response || '', { temporary: temporaryMode });
        printAssistantChunkEnd(utils, historyManager.stats(uid));
    } catch (err) {
        spinner.stop();
        if (err?.name === 'AbortError' || abortController.signal.aborted) {
            console.log('  ' + chalk.hex('#FBBF24')('■ Stopped by user.\n'));
        } else {
            printError(err.message || String(err));
        }
    } finally {
        process.removeListener('SIGINT', onSigint);
    }
}

main().catch(console.error);
