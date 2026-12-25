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
const { saveConfig, loadConfig } = require('../../agents/utils/config');

const USER_ID = 'default-user';
const TEMP_USER_ID = 'cli-temporary';
let temporaryMode = false;
const activeUserId = () => (temporaryMode ? TEMP_USER_ID : USER_ID);

// ── Slash commands ───────────────────────────────────────────────────────────
// Perintah kontrol diawali "/" supaya kata biasa seperti "exit" atau "sandbox"
// tetap bisa dibicarakan dengan model.
const COMMANDS = [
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

/** @returns {Promise<'exit'|true|false>} true = perintah dikenali dan sudah ditangani */
async function handleCommand(text) {
    const [cmd, arg] = text.toLowerCase().split(/\s+/);

    switch (cmd) {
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
            const handled = await handleCommand(text);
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
            for await (const chunk of streamModelResponse(uid, effectiveInput, { temporary: temporaryMode })) {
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
    const spinner = ora({ text: chalk.dim('Thinking…'), color: 'cyan', spinner: 'dots' }).start();
    let allowAll = false;

    const confirm = async ({ name, args, risk }) => {
        if (allowAll) return true;
        spinner.stop();
        const res = await showSelect({
            rl,
            title: `⚠  ${risk.toUpperCase()} action`,
            message: `Veril wants to run "${name}"\n\n${JSON.stringify(args || {}, null, 2).slice(0, 600)}`,
            choices: ['✔  Allow', '✔  Allow all for this message', '✖  Deny'],
            helpers: { dim, bold },
        });
        spinner.start(chalk.dim('Working…'));
        if (res?.index === 1) allowAll = true;
        return res?.index === 0 || res?.index === 1;
    };

    try {
        const uid = activeUserId();
        const result = await runAgentLoop({
            goal: slashSkill ? slashSkill.userPrompt : input,
            history: historyManager.getForPrompt(uid),
            source: temporaryMode ? 'cli-interactive-incognito' : 'cli-interactive',
            autonomous: false,
            confirm,
            systemExtra: slashSkill ? slashSkill.systemExtra : '',
            preloadedSkillNames: slashSkill ? [slashSkill.skillName] : [],
            onToolCall: (tc) => {
                spinner.stop();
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
                spinner.start(chalk.dim('Thinking…'));
            },
        });
        spinner.stop();
        printAssistantLabel(utils);
        const printer = new StreamPrinter(utils);
        printer.write(result.response || '(no text response)');
        printer.flush();
        recordTurn(uid, input, result.response || '', { temporary: temporaryMode });
        printAssistantChunkEnd(utils, historyManager.stats(uid));
    } catch (err) {
        spinner.stop();
        printError(err.message || String(err));
    }
}

main().catch(console.error);
