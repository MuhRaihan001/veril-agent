'use strict';

const { DEFAULT_PROVIDER_MODELS } = require('../defaults');
const { loadConfig } = require('../config-store');
const { getProviderApiKeys } = require('./api-key-manager');

function getModelForProvider(provider, config = loadConfig()) {
    const p = String(provider || '').toLowerCase();
    const currentProvider = String(config['current-provider'] || '').toLowerCase();
    const map = config.providerModels || {};
    if (p === currentProvider && config['current-models']) {
        return String(config['current-models']).trim();
    }
    if (map[p] && String(map[p]).trim()) {
        return String(map[p]).trim();
    }
    return DEFAULT_PROVIDER_MODELS[p] || '';
}

function isProviderConfigured(provider, config = loadConfig()) {
    const p = String(provider || '').toLowerCase();
    if (getProviderApiKeys(p, config).length > 0) return true;
    if (p === 'openai' && String(config['openai-base-url'] || '').trim()) return true;
    return false;
}

function getProviderSlots(provider, config = loadConfig()) {
    const p = String(provider || '').toLowerCase();
    const keys = getProviderApiKeys(p, config);
    const baseURL = p === 'openai' ? String(config['openai-base-url'] || '').trim() : '';
    if (keys.length > 0) {
        return keys.map((apiKey, keyIndex) => ({
            provider: p,
            keyIndex,
            keyCount: keys.length,
            apiKey,
            baseURL,
            isLocal: Boolean(baseURL),
        }));
    }
    if (p === 'openai' && baseURL) {
        return [{
            provider: p,
            keyIndex: 0,
            keyCount: 1,
            apiKey: '',
            baseURL,
            isLocal: true,
        }];
    }
    return [];
}

module.exports = {
    getModelForProvider,
    isProviderConfigured,
    getProviderSlots,
};
