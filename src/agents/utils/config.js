const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '../../../config.json');
const EXAMPLE_PATH = path.join(__dirname, '../../../config.example.json');

const VALID_PROVIDERS = ['gemini', 'claude', 'openai'];

const DEFAULT_CONFIG = {
    'current-provider': '',
    'current-models': '',
    'claude-api-key': '',
    'gemini-api-key': '',
    'openai-api-key': '',
    'openai-base-url': '',
    'stream-response': true,
    'active-skills': [],
    'mcp-servers': {},
    'autonomous': {
        enabled: true,
        maxSteps: 8,
        budget: {
            dailyMaxTokens: 0,
            dailyMaxCostUsd: 0,
            enforceInAutonomous: true,
            enforceInInteractive: false,
        },
        policy: {
            autoApproveWrites: false,
            autoApproveTools: [],
            blockedTools: [],
            enforceWorkspaceBoundary: true,
        },
        heartbeat: {
            enabled: false,
            cron: '*/15 * * * *',
            maxSteps: 6,
        },
        schedules: [],
        watchers: [],
        webhooks: {},
        notifications: {
            telegram: { botToken: '', chatId: '' },
            discordWebhookUrl: '',
            webhookUrl: '',
        },
    },
};

function ensureConfig() {
    if (!fs.existsSync(CONFIG_PATH)) {
        const seed = fs.existsSync(EXAMPLE_PATH)
            ? fs.readFileSync(EXAMPLE_PATH, 'utf-8')
            : JSON.stringify(DEFAULT_CONFIG, null, 4);
        fs.writeFileSync(CONFIG_PATH, seed);
    }
}

function loadConfig() {
    ensureConfig();
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
}

function saveConfig(updates) {
    ensureConfig();
    const config = { ...loadConfig(), ...updates };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 4));
    return config;
}

module.exports = { loadConfig, saveConfig, VALID_PROVIDERS, CONFIG_PATH, DEFAULT_CONFIG };
