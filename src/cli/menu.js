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
        require('./ui/chat');
    } else if (action === 'history') {
        delete require.cache[require.resolve('./menus/conversation-ui')];
        require('./menus/conversation-ui').conversationBrowser();
    } else if (action === 'daemon') {
        require('../../server').startServer().catch(err => {
            printErr('Daemon error: ' + err.message);
            process.exit(1);
        });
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
            { label: 'Conversation history', action: 'history' },
            { label: 'Start autonomous daemon (Web + Scheduler)', action: 'daemon' },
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
