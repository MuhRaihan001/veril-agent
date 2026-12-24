'use strict';

const readline = require('readline');
const { showSelect } = require('./ui/select');
const { loadConfig } = require('./ui/utils');
const { c, printScreenHeader, printKV, printErr } = require('./ui/theme');

function printBanner() {
    const cfg = loadConfig();
    const provider = cfg['current-provider'] || '';
    const model = cfg['current-models'] || '';
    const configured = Boolean(provider && model);

    let convCount = 0;
    try {
        const Conversations = require('../agents/utils/conversation');
        convCount = new Conversations().listConversations().length;
    } catch { /* non-fatal */ }

    let mcpCount = 0;
    try {
        const mcpStore = require('../mcp/config-store');
        mcpCount = mcpStore.listServers().filter(s => s.enabled).length;
    } catch { /* non-fatal */ }

    let oauthCount = 0;
    try {
        const { oauthManager } = require('../mcp/providers');
        oauthCount = oauthManager.listConnections().filter(x => x.status === 'connected').length;
    } catch { /* non-fatal */ }

    printScreenHeader('Workspace', 'Autonomous AI Agent CLI');
    printKV('Workspace', c.accent(process.cwd()));
    printKV('Status', configured ? c.ok('ready') : c.warn('not configured'));
    printKV('Provider', configured ? c.text(`${provider} / ${model}`) : c.muted('—'));
    printKV('Connectivity', c.secondary(`${mcpCount} MCP enabled  ·  ${oauthCount} OAuth connected  ·  ${convCount} saved sessions`));
    console.log();
}

function launchAction(action) {
    if (action === 'chat') {
        delete require.cache[require.resolve('./ui/chat')];
        require('./ui/chat');
    } else if (action === 'chat-resume') {
        process.env.VERIL_RESUME = '1';
        delete require.cache[require.resolve('./ui/chat')];
        require('./ui/chat');
    } else if (action === 'cli-shortcut') {
        const bg = require('../autonomous/background');
        const st = bg.getCliShortcutStatus();
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        console.log();
        console.log('  ' + c.text.bold('Global CLI Shortcut (reopen chat anytime)'));
        console.log('  ' + c.muted(`Current: ${st.installed ? st.hotkey : 'not set'}`));
        console.log('  ' + c.muted('Enter a hotkey (e.g. Ctrl+Alt+V), type "remove" to delete, or leave blank to cancel:'));
        rl.question('\n  ' + c.accent('› '), (ans) => {
            rl.close();
            const val = String(ans || '').trim();
            if (!val) {
                delete require.cache[require.resolve('./menu')];
                require('./menu');
                return;
            }
            try {
                if (val.toLowerCase() === 'remove' || val.toLowerCase() === 'off') {
                    bg.removeCliShortcut();
                    console.log('\n  ' + c.ok('✓ Global CLI shortcut removed.\n'));
                } else {
                    const r = bg.installCliShortcut(val);
                    console.log('\n  ' + c.ok(`✓ Global CLI shortcut set to ${r.hotkey} (${r.terminal}).`));
                    console.log('  ' + c.muted('  Press it from anywhere on Windows to reopen your last Veril chat session.\n'));
                }
            } catch (err) {
                printErr(err.message);
            }
            setTimeout(() => {
                delete require.cache[require.resolve('./menu')];
                require('./menu');
            }, 900);
        });
    } else if (action === 'web-shortcut') {
        const bg = require('../autonomous/background');
        const st = bg.getWebShortcutStatus();
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        console.log();
        console.log('  ' + c.text.bold('Global Web Daemon Shortcut (open browser anytime)'));
        console.log('  ' + c.muted(`Current: ${st.installed ? st.hotkey : 'not set'}`));
        console.log('  ' + c.muted('Enter a hotkey (e.g. Ctrl+Alt+W), type "remove" to delete, or leave blank to cancel:'));
        rl.question('\n  ' + c.accent('› '), (ans) => {
            rl.close();
            const val = String(ans || '').trim();
            if (!val) {
                delete require.cache[require.resolve('./menu')];
                require('./menu');
                return;
            }
            try {
                if (val.toLowerCase() === 'remove' || val.toLowerCase() === 'off') {
                    bg.removeWebShortcut();
                    console.log('\n  ' + c.ok('✓ Global Web Daemon shortcut removed.\n'));
                } else {
                    const r = bg.installWebShortcut(val);
                    console.log('\n  ' + c.ok(`✓ Global Web Daemon shortcut set to ${r.hotkey}.`));
                    console.log('  ' + c.muted('  Press it from anywhere on Windows to auto-start daemon & open Web UI in browser.\n'));
                }
            } catch (err) {
                printErr(err.message);
            }
            setTimeout(() => {
                delete require.cache[require.resolve('./menu')];
                require('./menu');
            }, 900);
        });
    } else if (action === 'history') {
        delete require.cache[require.resolve('./menus/conversation-ui')];
        require('./menus/conversation-ui').conversationBrowser();
    } else if (action === 'daemon') {
        require('../../server').startServer().catch(err => {
            printErr('Daemon error: ' + err.message);
            process.exit(1);
        });
    } else if (action === 'daemon-bg') {
        const bg = require('../autonomous/background');
        const res = bg.startBackground();
        console.log();
        console.log(c.ok(res.alreadyRunning
            ? `  ✓ Daemon already running in background (PID ${res.pid}, http://localhost:${res.port})`
            : `  ✓ Daemon started in background (PID ${res.pid}, http://localhost:${res.port}) — safe to close terminal.`));
        console.log(c.muted(`    Logs: ${res.logFile}\n`));
        process.exit(0);
    } else if (action === 'daemon-stop') {
        const bg = require('../autonomous/background');
        const res = bg.stopBackground();
        console.log();
        console.log(res.wasRunning
            ? c.ok(`  ✓ Stopped background daemon (PID ${res.pid}).\n`)
            : c.muted('  • Background daemon is not running.\n'));
        process.exit(0);
    } else if (action === 'daemon-autostart') {
        const bg = require('../autonomous/background');
        const next = !bg.isAutoStartEnabled();
        bg.setAutoStart(next);
        console.log();
        console.log(next
            ? c.ok('  ✓ Auto-start on Windows boot ENABLED.\n')
            : c.muted('  ○ Auto-start on Windows boot DISABLED.\n'));
        process.exit(0);
    } else if (action === 'mcp') {
        delete require.cache[require.resolve('./menus/mcp-config')];
        require('./menus/mcp-config').mcpMenu().catch(err => {
            printErr('MCP menu error: ' + err.message);
            process.exit(1);
        });
    } else if (action === 'autonomous') {
        delete require.cache[require.resolve('./menus/autonomous-config')];
        require('./menus/autonomous-config').autonomousMenu().catch(err => {
            printErr('Autonomous menu error: ' + err.message);
            process.exit(1);
        });
    } else if (action === 'skills') {
        delete require.cache[require.resolve('./menus/skills')];
        require('./menus/skills').skillManager().catch(err => {
            printErr('Skill manager error: ' + err.message);
            process.exit(1);
        });
    } else if (action === 'configure') {
        delete require.cache[require.resolve('./menus/configure')];
        require('./menus/configure');
    } else if (action === 'intro') {
        delete require.cache[require.resolve('./menus/introduction')];
        require('./menus/introduction');
    } else if (action === 'setup') {
        require('./setup');
    }
}

const SUBMENUS = {
    sessions: {
        title: 'Sessions & Daemon',
        message: 'Choose a session or runtime action:',
        items: [
            { label: 'Resume last CLI chat session', action: 'chat-resume' },
            { label: 'Conversation history', action: 'history' },
            { label: 'Set custom global CLI shortcut (reopen chat anytime)', action: 'cli-shortcut' },
            { label: 'Set custom global Web Daemon shortcut (open browser anytime)', action: 'web-shortcut' },
            { label: 'Start daemon in background (stays running if terminal closes)', action: 'daemon-bg' },
            { label: 'Start daemon in foreground (live terminal logs)', action: 'daemon' },
            { label: 'Stop background daemon', action: 'daemon-stop' },
            { label: 'Toggle auto-start on Windows boot (ON / OFF)', action: 'daemon-autostart' },
            { label: '← Back to Main Menu', action: 'back' },
        ],
    },
    integrations: {
        title: 'Integrations & Skills',
        message: 'Manage external connectors and agent capabilities:',
        items: [
            { label: 'Manage MCP servers', action: 'mcp' },
            { label: 'Autonomous, OAuth & Email', action: 'autonomous' },
            { label: 'Manage skills', action: 'skills' },
            { label: '← Back to Main Menu', action: 'back' },
        ],
    },
    settings: {
        title: 'Settings & Profile',
        message: 'Configure model, profile, and initial setup:',
        items: [
            { label: 'Configure agent (Provider / Model / API Key)', action: 'configure' },
            { label: 'Tell Veril about you', action: 'intro' },
            { label: 'Run initial setup', action: 'setup' },
            { label: '← Back to Main Menu', action: 'back' },
        ],
    },
};

async function main() {
    while (true) {
        printBanner();
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

        const top = await showSelect({
            rl,
            title: 'Main Menu',
            message: 'Select a category:',
            choices: [
                'Start conversation',
                'Sessions & Daemon',
                'Integrations & Skills',
                'Settings & Profile',
                'Exit',
            ],
        });

        if (!top || top.index === 4) {
            rl.close();
            console.log('\n  ' + c.muted(top ? 'Session ended.\n' : 'Cancelled.\n'));
            process.exit(0);
        }

        if (top.index === 0) {
            rl.close();
            launchAction('chat');
            return;
        }

        const key = top.index === 1 ? 'sessions' : (top.index === 2 ? 'integrations' : 'settings');
        const sub = SUBMENUS[key];
        const picked = await showSelect({
            rl,
            title: sub.title,
            message: sub.message,
            choices: sub.items.map(i => i.label),
        });

        rl.close();
        if (!picked) continue;

        const item = sub.items[picked.index];
        if (!item || item.action === 'back') continue;

        launchAction(item.action);
        return;
    }
}

main().catch(err => {
    printErr('Fatal error: ' + err.message);
    process.exit(1);
});
