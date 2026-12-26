#!/usr/bin/env node
const readline = require('readline');
const chalk = require('chalk');
const { showSelect } = require('../ui/select');
const { loadConfig, printError } = require('../ui/utils');
const {
    saveConfig,
    VALID_PROVIDERS,
    normalizeApiKeys,
    parseApiKeysInput,
    getProviderApiKeys,
} = require('../../agents/utils/config');
const { getProvidersSummary, clearCooldown, maskApiKey } = require('../../agents/utils/failover');

const dim = s => chalk.dim(s);
const bold = s => chalk.bold(s);

function printConfigHeader() {
    const { printScreenHeader, printKV, c } = require('../ui/theme');
    printScreenHeader('Configure Agent', 'Switch model, API key pools (arrays), and auto-failover');
    const cfg = loadConfig();
    const summary = getProvidersSummary(cfg);
    const provider = cfg['current-provider'] || 'not set';
    const model = cfg['current-models'] || 'not set';

    printKV('Provider', provider === 'not set' ? c.warn('not set') : c.accent(provider));
    printKV('Model', model === 'not set' ? c.warn('not set') : c.text(model));
    printKV('Auto-Failover', summary.autoFailover ? c.ok('ON (rotate keys → switch provider)') : c.muted('OFF'));

    for (const p of summary.providers) {
        const keys = p.keys || [];
        let desc;
        if (keys.length === 0) {
            desc = p.baseURL ? c.ok('✓ local ') + c.muted(p.baseURL) : c.muted('— not set');
        } else {
            const preview = keys.slice(0, 2).map(k => k.masked).join(', ') + (keys.length > 2 ? `, +${keys.length - 2} more` : '');
            desc = c.ok(`✓ ${keys.length} key${keys.length > 1 ? 's' : ''} `) + c.muted(`(${preview})`);
        }
        printKV(`${p.provider} keys`, desc);
    }
    console.log();
}

function askInput(rl, question, { mask = false, validate = null } = {}) {
    return new Promise(resolve => {
        const label = chalk.cyan('❯ ') + chalk.white(question + ' ');

        function attempt() {
            process.stdout.write(label);

            if (mask && process.stdin.isTTY) {
                process.stdin.setRawMode(true);
                let buf = '';

                function onKey(b) {
                    const ch = b.toString();
                    if (ch === '\r' || ch === '\n') {
                        process.stdin.setRawMode(false);
                        process.stdin.removeListener('data', onKey);
                        process.stdout.write('\n');
                        const val = buf.trim();
                        if (validate) {
                            const err = validate(val);
                            if (err) {
                                printError(err);
                                buf = '';
                                attempt();
                                return;
                            }
                        }
                        resolve(val);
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
                if (process.stdin.isTTY) process.stdin.setRawMode(false);
                rl.resume();
                rl.question('', ans => {
                    const val = ans.trim();
                    if (validate) {
                        const err = validate(val);
                        if (err) {
                            printError(err);
                            attempt();
                            return;
                        }
                    }
                    resolve(val || null);
                });
            }
        }

        attempt();
    });
}

async function pageManageApiKeys(rl) {
    while (true) {
        printConfigHeader();
        const cfg = loadConfig();

        const providerResult = await showSelect({
            rl,
            title: '⚙   Manage API Key Pools  →  Choose Provider',
            message: 'Select a provider to stack/manage its API key array:',
            choices: [
                ...VALID_PROVIDERS.map(p => {
                    const cnt = getProviderApiKeys(p, cfg).length;
                    return `${getProviderIcon(p)}  ${p.padEnd(8)} (${cnt} key${cnt === 1 ? '' : 's'})`;
                }),
                '↻  Reset all cooldowns',
                '← Back',
            ],
            helpers: { dim, bold },
        });

        if (!providerResult || providerResult.value === '← Back') return;
        if (providerResult.index === VALID_PROVIDERS.length) {
            clearCooldown();
            console.log('\n' + chalk.green('✔  All token & provider cooldowns cleared.\n'));
            await pause(rl);
            continue;
        }

        const provider = VALID_PROVIDERS[providerResult.index];
        await pageManageProviderKeyList(rl, provider);
    }
}

async function pageManageProviderKeyList(rl, provider) {
    while (true) {
        printConfigHeader();
        const cfg = loadConfig();
        const keys = getProviderApiKeys(provider, cfg);
        const summary = getProvidersSummary(cfg);
        const pInfo = summary.providers.find(p => p.provider === provider);

        console.log(chalk.cyan('┌─') + ' ' + bold(chalk.white(`${provider.toUpperCase()} API Key Pool (${keys.length} key${keys.length === 1 ? '' : 's'})`)));
        if (!keys.length) {
            console.log(chalk.cyan('│') + '  ' + dim('No keys configured yet.'));
        } else {
            for (const k of (pInfo?.keys || [])) {
                const st = k.cooldownRemainingSec > 0
                    ? chalk.yellow(`cooldown ${k.cooldownRemainingSec}s`)
                    : chalk.green('ready');
                console.log(chalk.cyan('│') + `  ${dim(`#${k.index + 1}`)}  ${chalk.white(k.masked)}  ${st}`);
            }
        }
        console.log(chalk.cyan('│'));
        console.log();

        const choices = [
            '➕  Add API key(s) to pool',
            ...(keys.length > 0 ? ['🗑  Remove an API key'] : []),
            ...(keys.length > 1 ? ['⬆  Set a key as primary (#1)'] : []),
            ...(keys.length > 0 ? ['✖  Clear all keys for ' + provider] : []),
            '← Back',
        ];

        const act = await showSelect({
            rl,
            title: `🔑  ${provider} Keys`,
            message: 'Choose an action:',
            choices,
        });

        if (!act || act.value === '← Back') return;

        if (act.value.startsWith('➕')) {
            console.log(dim('\n  Paste one API key, or multiple keys separated by comma (,).'));
            const raw = await askInput(rl, `${provider} API key(s):`, { mask: false });
            if (raw) {
                const incoming = parseApiKeysInput(raw);
                if (incoming.length) {
                    const merged = normalizeApiKeys([...keys, ...incoming]);
                    saveConfig({ [`${provider}-api-key`]: merged });
                    console.log('\n' + chalk.green(`✔  Saved! ${provider} now has ${merged.length} key(s) in pool.\n`));
                }
            }
            await pause(rl);
        } else if (act.value.startsWith('🗑')) {
            const pick = await showSelect({
                rl,
                title: `Remove key from ${provider}`,
                choices: [
                    ...keys.map((k, i) => `#${i + 1}  ${maskApiKey(k)}`),
                    '← Cancel',
                ],
            });
            if (pick && pick.index < keys.length) {
                const next = [...keys];
                next.splice(pick.index, 1);
                saveConfig({ [`${provider}-api-key`]: next });
                clearCooldown(provider);
                console.log('\n' + chalk.green(`✔  Removed key #${pick.index + 1}. Remaining: ${next.length}.\n`));
                await pause(rl);
            }
        } else if (act.value.startsWith('⬆')) {
            const pick = await showSelect({
                rl,
                title: `Move key to #1 (Primary) for ${provider}`,
                choices: [
                    ...keys.map((k, i) => `#${i + 1}  ${maskApiKey(k)}`),
                    '← Cancel',
                ],
            });
            if (pick && pick.index < keys.length && pick.index > 0) {
                const next = [...keys];
                const [moved] = next.splice(pick.index, 1);
                next.unshift(moved);
                saveConfig({ [`${provider}-api-key`]: next });
                clearCooldown(provider);
                console.log('\n' + chalk.green(`✔  Moved ${maskApiKey(moved)} to primary (#1).\n`));
                await pause(rl);
            }
        } else if (act.value.startsWith('✖')) {
            saveConfig({ [`${provider}-api-key`]: [] });
            clearCooldown(provider);
            console.log('\n' + chalk.yellow(`✔  Cleared all API keys for ${provider}.\n`));
            await pause(rl);
        }
    }
}

async function pageSwitchModel(rl) {
    printConfigHeader();
    const summary = getProvidersSummary();

    const choices = summary.catalog.map(m => {
        const mark = m.isActive ? chalk.green('✓ ') : '  ';
        const icon = getProviderIcon(m.provider);
        const keyInfo = m.configured
            ? dim(`[${m.readyKeyCount}/${m.keyCount || 1} keys]`)
            : dim('[no key]');
        return `${mark}${icon} ${m.label} ${dim(`(${m.provider} · ${m.tier || 'std'})`)} ${keyInfo}`;
    });
    choices.push('  ✏  Custom model name…');
    choices.push('  ← Back');

    const result = await showSelect({
        rl,
        title: '🤖  Switch Model',
        message: 'Choose a model across Gemini, Claude, or OpenAI:',
        choices,
        helpers: { dim, bold },
    });

    if (!result || result.index === choices.length - 1) return;

    let provider;
    let modelName;

    if (result.index === choices.length - 2) {
        const pPick = await showSelect({
            rl,
            title: 'Custom Model  →  Choose Provider',
            choices: [
                ...VALID_PROVIDERS.map(p => `${getProviderIcon(p)}  ${p}`),
                '← Cancel',
            ],
        });
        if (!pPick || pPick.index >= VALID_PROVIDERS.length) return;
        provider = VALID_PROVIDERS[pPick.index];
        modelName = await askInput(rl, 'Custom model name:', {
            validate: val => {
                if (!val) return 'Model name cannot be empty.';
                if (val.length < 2) return 'Model name too short.';
                return null;
            },
        });
        if (!modelName) return;
    } else {
        const item = summary.catalog[result.index];
        provider = item.provider;
        modelName = item.id;
    }

    const cur = loadConfig();
    const nextModels = { ...(cur.providerModels || {}), [provider]: modelName };
    saveConfig({
        'current-provider': provider,
        'current-models': modelName,
        providerModels: nextModels,
    });
    console.log('\n' + chalk.green('✔  Switched to ') + chalk.hex(providerHex(provider))(provider) + ' / ' + chalk.yellow(modelName) + '\n');
    await pause(rl);
}

async function pageResetConfig(rl) {
    printConfigHeader();

    const result = await showSelect({
        rl,
        title: '⚠   Reset Configuration',
        message: 'This will clear all API keys, provider, and model settings.\n\nAre you sure?',
        choices: [
            '✖  Yes, reset everything',
            '← No, go back',
        ],
        helpers: { dim, bold },
    });

    if (!result || result.value.startsWith('←')) return;

    saveConfig({
        'current-models': '',
        'current-provider': '',
        'gemini-api-key': [],
        'claude-api-key': [],
        'openai-api-key': [],
        'stream': false,
    });
    clearCooldown();

    console.log('\n' + chalk.red('✔  Configuration reset.\n'));
    await pause(rl);
}

async function main() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

    while (true) {
        printConfigHeader();
        const cfg = loadConfig();
        const foOn = cfg.autoFailover !== false;

        const result = await showSelect({
            rl,
            title: '⚙   Configure Agent',
            message: 'What would you like to configure?',
            choices: [
                '🤖  Switch model / provider',
                '🔑  Manage API keys (stacked array pool)',
                `⇄   Toggle Auto-Failover (currently ${foOn ? 'ON' : 'OFF'})`,
                '↩   Reset all settings',
                '← Back to main menu',
            ],
            helpers: { dim, bold },
        });

        if (!result) break;

        if (result.index === 0) {
            await pageSwitchModel(rl);
        } else if (result.index === 1) {
            await pageManageApiKeys(rl);
        } else if (result.index === 2) {
            saveConfig({ autoFailover: !foOn });
            console.log('\n' + chalk.green(`✔  Auto-Failover is now ${!foOn ? 'ON' : 'OFF'}.\n`));
            await pause(rl);
        } else if (result.index === 3) {
            await pageResetConfig(rl);
        } else {
            rl.close();
            delete require.cache[require.resolve('../menu')];
            require('../menu');
            return;
        }
    }

    rl.close();
    require('../menu');
}

function pause(rl) {
    return new Promise(resolve => {
        process.stdout.write(dim('  Press Enter to continue…'));
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        rl.resume();
        rl.once('line', () => resolve());
    });
}

function getProviderIcon(provider) {
    return { claude: '✴', gemini: '✦', openai: '◎' }[provider] || '⚪';
}

function providerHex(provider) {
    return { claude: '#d97706', openai: '#10a37f', gemini: '#4285f4' }[provider] || '#ffffff';
}

main().catch(err => {
    console.error(chalk.red('Fatal error: ') + err.message);
    process.exit(1);
});
