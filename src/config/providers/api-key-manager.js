'use strict';

/**
 * Centralized API key normalization, parsing, masking, and retrieval.
 * Supports stacked key arrays (`["token1", "token2", ...]`) and legacy single-string values.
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

function parseApiKeysInput(input) {
    if (Array.isArray(input)) return normalizeApiKeys(input);
    if (typeof input !== 'string') return [];
    return normalizeApiKeys(input.split(/[\r\n,]+/));
}

function maskApiKey(key) {
    const s = String(key || '').trim();
    if (!s) return '';
    if (s.length <= 8) return '••••';
    return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function getProviderApiKeys(provider, config) {
    const p = String(provider || '').toLowerCase();
    return normalizeApiKeys(config?.[`${p}-api-key`]);
}

function getPrimaryApiKey(provider, config) {
    const keys = getProviderApiKeys(provider, config);
    return keys[0] || '';
}

module.exports = {
    normalizeApiKeys,
    parseApiKeysInput,
    maskApiKey,
    getProviderApiKeys,
    getPrimaryApiKey,
};
