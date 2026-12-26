const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '../../../config.json');
const EXAMPLE_PATH = path.join(__dirname, '../../../config.example.json');

const VALID_PROVIDERS = ['gemini', 'claude', 'openai'];

const MODEL_CATALOG = [
    // Gemini
    { provider: 'gemini', id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', tier: 'Fast', badge: 'Default', description: 'Fast & balanced everyday model' },
    { provider: 'gemini', id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', tier: 'Pro', badge: 'Reasoning', description: 'Deep reasoning & complex coding' },
    { provider: 'gemini', id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite', tier: 'Lite', badge: '', description: 'Ultra-fast lightweight tasks' },
    { provider: 'gemini', id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', tier: 'Stable', badge: '', description: 'Reliable previous-gen flash' },
    // Claude
    { provider: 'claude', id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', tier: 'Balanced', badge: 'Popular', description: 'Strong coding & agent workflows' },
    { provider: 'claude', id: 'claude-opus-4-5', label: 'Claude Opus 4.5', tier: 'Max', badge: 'Pro', description: 'Highest capability for hard tasks' },
    { provider: 'claude', id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', tier: 'Fast', badge: '', description: 'Low-latency lightweight Claude' },
    // OpenAI
    { provider: 'openai', id: 'gpt-4o', label: 'GPT-4o', tier: 'Flagship', badge: '', description: 'Versatile multimodal flagship' },
    { provider: 'openai', id: 'gpt-4.1', label: 'GPT-4.1', tier: 'Coding', badge: 'New', description: 'Tuned for coding & tool calling' },
    { provider: 'openai', id: 'gpt-4o-mini', label: 'GPT-4o Mini', tier: 'Fast', badge: '', description: 'Fast & cost-efficient' },
    { provider: 'openai', id: 'o3-mini', label: 'o3-mini', tier: 'Reasoning', badge: '', description: 'Compact reasoning model' },
];

const DEFAULT_CONFIG = {
    'current-provider': '',
    'current-models': '',
    'claude-api-key': [],
    'gemini-api-key': [],
    'openai-api-key': [],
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

/**
 * Normalize an API key config value (string or string[]) into a clean, deduplicated string[].
 */
function normalizeApiKeys(value) {
    const rawList = Array.isArray(value)
        ? value
        : (typeof value === 'string' ? [value] : []);
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
        const s = String(item || '').trim();
        if (!s || seen.has(s)) continue;
        seen.add(s);
        out.push(s);
    }
    return out;
}

/**
 * Parse user-supplied raw input (single key, comma/newline-separated string, or array) into keys.
 */
function parseApiKeysInput(input) {
    if (Array.isArray(input)) return normalizeApiKeys(input);
    if (typeof input !== 'string') return [];
    const parts = input.split(/[\r\n,]+/);
    return normalizeApiKeys(parts);
}

function getProviderApiKeys(provider, config = loadConfig()) {
    const p = String(provider || '').toLowerCase();
    return normalizeApiKeys(config?.[`${p}-api-key`]);
}

function getPrimaryApiKey(provider, config = loadConfig()) {
    const keys = getProviderApiKeys(provider, config);
    return keys[0] || '';
}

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
    for (const p of VALID_PROVIDERS) {
        const k = `${p}-api-key`;
        if (config[k] !== undefined) {
            config[k] = normalizeApiKeys(config[k]);
        }
    }
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 4));
    return config;
}

module.exports = {
    loadConfig,
    saveConfig,
    VALID_PROVIDERS,
    MODEL_CATALOG,
    CONFIG_PATH,
    DEFAULT_CONFIG,
    normalizeApiKeys,
    parseApiKeysInput,
    getProviderApiKeys,
    getPrimaryApiKey,
};
