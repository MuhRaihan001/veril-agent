#!/usr/bin/env node
'use strict';

/**
 * Veril Autonomous v2.0 — One-Command Auto Setup
 * Works immediately after `git clone` (even before `npm install`):
 *   node src/cli/setup.js   (or: npm run setup)
 *
 * 1. Installs npm dependencies if `node_modules` is missing
 * 2. Ensures required directories (`skills/`, `data/`, `conversations/`)
 * 3. Creates or safely backfills `config.json` with Veril v2.0 defaults (never overwrites user keys)
 * 4. Creates `.env` template if missing
 * 5. Initializes OAuth AES-256-GCM encryption key (`.han-secret.key`) if missing
 * 6. Ensures sensitive files are listed in `.gitignore`
 * 7. Links global `veril` CLI command (`npm link`) if not yet on PATH
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const PATHS = {
    nodeModules: path.join(ROOT, 'node_modules'),
    config: path.join(ROOT, 'config.json'),
    env: path.join(ROOT, '.env'),
    gitignore: path.join(ROOT, '.gitignore'),
    skills: path.join(ROOT, 'skills'),
    data: path.join(ROOT, 'data'),
    conversations: path.join(ROOT, 'conversations'),
};

function buildDefaultConfig() {
    return {
        'current-models': '',
        'current-provider': '',
        'gemini-api-key': [],
        'claude-api-key': [],
        'openai-api-key': [],
        'openai-base-url': '',
        autoFailover: true,
        providerModels: {},
        'stream-response': true,
        sandbox: false,
        'agent-mode': true,
        'active-skills': [],
        projectRoots: [path.join(os.homedir(), 'Documents')],
        mcpServers: {},
        autonomous: {
            enabled: true,
            autoStartOnBoot: false,
            cliShortcutHotkey: '',
            webShortcutHotkey: '',
            maxSteps: 8,
            interactiveMaxSteps: 15,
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
            notifications: {
                console: true,
                discordWebhookUrl: '',
                telegram: { botToken: '', chatId: '' },
                webhookUrl: '',
            },
            emailTriage: {
                enabled: false,
                realtime: true,
                pollIntervalSec: 20,
                cron: '*/15 * * * *',
                query: 'is:unread newer_than:1d',
                vipSenders: [],
                importantKeywords: ['urgent', 'invoice', 'deadline', 'otp', 'security'],
                ignoreKeywords: ['unsubscribe', 'newsletter', 'promo'],
            },
            heartbeat: {
                enabled: false,
                cron: '*/30 * * * *',
                maxSteps: 6,
            },
            schedules: [],
            watchers: [],
        },
    };
}

const DEFAULT_ENV = [
    '# Veril Autonomous Environment Variables',
    'PORT=3000',
    '',
    '# Optional Web Search APIs (falls back to Gemini Google Search / News RSS if empty)',
    'TAVILY_API_KEY=',
    'BRAVE_SEARCH_API_KEY=',
    '',
    '# Optional MySQL Database (for NLP-to-SQL tool)',
    'DATABASE_HOST=',
    'DATABASE_USER=',
    'DATABASE_PASSWORD=',
    'DATABASE_NAME=',
    '',
].join('\n');

const REQUIRED_GITIGNORE = [
    'node_modules/',
    '.env',
    'config.json',
    '.han-secret.key',
    '.agent-audit.log',
    'data/',
    'conversations/',
];

function deepMergeMissing(target, defaults) {
    let changed = false;
    for (const [k, v] of Object.entries(defaults)) {
        if (target[k] === undefined) {
            target[k] = v;
            changed = true;
        } else if (
            v && typeof v === 'object' && !Array.isArray(v) &&
            target[k] && typeof target[k] === 'object' && !Array.isArray(target[k])
        ) {
            if (deepMergeMissing(target[k], v)) changed = true;
        }
    }
    return changed;
}

function logOk(msg) { console.log(`  \x1b[32m✓\x1b[0m ${msg}`); }
function logInfo(msg) { console.log(`  \x1b[36m•\x1b[0m ${msg}`); }
function logWarn(msg) { console.log(`  \x1b[33m!\x1b[0m ${msg}`); }

function ensureDependencies() {
    let missingDeps = [];
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
        const deps = Object.keys(pkg.dependencies || {});
        missingDeps = deps.filter(dep => !fs.existsSync(path.join(PATHS.nodeModules, ...dep.split('/'))));
    } catch { /* fallback to node_modules existence check */ }

    if (fs.existsSync(PATHS.nodeModules) && missingDeps.length === 0) {
        logInfo('Dependencies already installed (all package.json modules verified).');
        return;
    }
    logInfo(missingDeps.length
        ? `Installing missing npm dependencies (${missingDeps.join(', ')})...`
        : 'Installing npm dependencies...');
    const res = spawnSync('npm', ['install'], { cwd: ROOT, stdio: 'inherit', shell: true });
    if (res.status !== 0) {
        throw new Error('npm install failed.');
    }
    logOk('Installed npm dependencies.');
}

function ensureDirectories() {
    for (const [name, dirPath] of [
        ['skills/', PATHS.skills],
        ['data/', PATHS.data],
        ['conversations/', PATHS.conversations],
    ]) {
        if (!fs.existsSync(dirPath)) {
            fs.mkdirSync(dirPath, { recursive: true });
            logOk(`Created ${name}`);
        } else {
            logInfo(`${name} ready.`);
        }
    }
}

function migrateApiKeyArrays(cfg) {
    let migrated = false;
    for (const keyField of ['gemini-api-key', 'claude-api-key', 'openai-api-key']) {
        const val = cfg[keyField];
        if (typeof val === 'string') {
            const trimmed = val.trim();
            cfg[keyField] = trimmed ? [trimmed] : [];
            migrated = true;
        } else if (Array.isArray(val)) {
            const clean = Array.from(new Set(val.map(v => String(v || '').trim()).filter(Boolean)));
            if (clean.length !== val.length || clean.some((v, i) => v !== val[i])) {
                cfg[keyField] = clean;
                migrated = true;
            }
        }
    }
    return migrated;
}

function ensureConfig() {
    const defaults = buildDefaultConfig();
    if (!fs.existsSync(PATHS.config)) {
        fs.writeFileSync(PATHS.config, JSON.stringify(defaults, null, 2), 'utf8');
        logOk('Created config.json with Veril v2.0 defaults (array API key pools).');
        return;
    }
    try {
        const current = JSON.parse(fs.readFileSync(PATHS.config, 'utf8'));
        const backfilled = deepMergeMissing(current, defaults);
        const migratedKeys = migrateApiKeyArrays(current);
        if (backfilled || migratedKeys) {
            fs.writeFileSync(PATHS.config, JSON.stringify(current, null, 2), 'utf8');
            if (migratedKeys) {
                logOk('Migrated legacy string API keys to array pools in config.json (existing keys preserved).');
            }
            if (backfilled) {
                logOk('Updated config.json with newly added Veril v2.0 fields (existing keys preserved).');
            }
        } else {
            logInfo('config.json is up to date.');
        }
    } catch (err) {
        logWarn(`config.json exists but could not be parsed (${err.message}); left untouched.`);
    }
}

function ensureEnv() {
    if (!fs.existsSync(PATHS.env)) {
        fs.writeFileSync(PATHS.env, DEFAULT_ENV, 'utf8');
        logOk('Created .env template.');
    } else {
        logInfo('.env already exists (preserved).');
    }
}

function ensureOAuthKey() {
    try {
        const { getOrCreateKey } = require('../mcp/oauth/encryption');
        if (typeof getOrCreateKey === 'function') {
            getOrCreateKey();
            logOk('OAuth encryption key (.han-secret.key) verified.');
        }
    } catch (err) {
        logWarn(`Skipped OAuth encryption key check: ${err.message}`);
    }
}

function ensureGitignore() {
    const existing = fs.existsSync(PATHS.gitignore)
        ? fs.readFileSync(PATHS.gitignore, 'utf8')
        : '';
    const lines = existing.split(/\r?\n/).map(l => l.trim());
    const missing = REQUIRED_GITIGNORE.filter(entry => !lines.includes(entry));
    if (missing.length > 0) {
        const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
        fs.appendFileSync(PATHS.gitignore, `${prefix}# Veril local secrets & runtime data\n${missing.join('\n')}\n`, 'utf8');
        logOk(`Protected sensitive paths in .gitignore (${missing.join(', ')}).`);
    } else {
        logInfo('.gitignore already protects local secrets & runtime data.');
    }
}

function ensureGlobalCliLink(skipLink) {
    if (skipLink) return;
    const whichCmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const check = spawnSync(whichCmd, ['veril'], { encoding: 'utf8', stdio: 'pipe' });
    if (check.status === 0 && (check.stdout || '').trim()) {
        logInfo(`Global CLI "veril" already linked (${check.stdout.trim().split(/\r?\n/)[0]}).`);
        return;
    }
    logInfo('Linking global "veril" command (npm link)...');
    const res = spawnSync('npm', ['link'], { cwd: ROOT, stdio: 'pipe', shell: true });
    if (res.status === 0) {
        logOk('Global command "veril" is now available from any folder.');
    } else {
        logWarn('Could not auto-link global "veril" command. Run "npm link" manually if needed.');
    }
}

async function setup() {
    const args = new Set(process.argv.slice(2));
    const noLaunch = args.has('--no-launch');
    const skipLink = args.has('--skip-link');

    console.log('\n  \x1b[32m\x1b[1mVeril Autonomous v2.0 — Auto Setup\x1b[0m\n');

    ensureDependencies();
    ensureDirectories();
    ensureConfig();
    ensureEnv();
    ensureOAuthKey();
    ensureGitignore();
    ensureGlobalCliLink(skipLink);

    console.log('\n  \x1b[32m✓ Setup complete!\x1b[0m');
    console.log('  Run \x1b[36mveril\x1b[0m (menu), \x1b[36mveril chat\x1b[0m (chat), \x1b[36mveril model\x1b[0m (switch model), \x1b[36mveril keys\x1b[0m (API key pools), \x1b[36mveril daemon start\x1b[0m (background), or \x1b[36mveril web\x1b[0m (Web UI).\n');

    if (!noLaunch) {
        delete require.cache[require.resolve('./menu')];
        require('./menu');
    }
}

setup().catch(err => {
    console.error('\n  \x1b[31m✖ Setup failed:\x1b[0m ' + (err.message || err));
    process.exit(1);
});
