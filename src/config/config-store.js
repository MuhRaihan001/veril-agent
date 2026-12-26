'use strict';

const fs = require('fs');
const path = require('path');
const { VALID_PROVIDERS, DEFAULT_CONFIG } = require('./defaults');
const { normalizeApiKeys } = require('./providers/api-key-manager');

const CONFIG_PATH = path.join(__dirname, '../../config.json');
const EXAMPLE_PATH = path.join(__dirname, '../../config.example.json');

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
    CONFIG_PATH,
    EXAMPLE_PATH,
    ensureConfig,
    loadConfig,
    saveConfig,
};
