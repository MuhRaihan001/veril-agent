'use strict';

const fs = require('fs');
const path = require('path');
const { OAuthManager, discoverOAuthMetadata } = require('../oauth/oauth-manager');

const CUSTOM_PROVIDERS_FILE = path.join(__dirname, '../../../data/custom-providers.json');

const builtInProviders = [
    require('./gmail'),
    require('./google-calendar'),
    require('./canva'),
    require('./figma'),
    require('./notion'),
    require('./google-workspace'),
    require('./slack'),
    require('./linear'),
];

const registry = new Map(builtInProviders.map(p => [p.id, p]));

function loadCustomProvidersFromDisk() {
    if (!fs.existsSync(CUSTOM_PROVIDERS_FILE)) return [];
    try {
        const list = JSON.parse(fs.readFileSync(CUSTOM_PROVIDERS_FILE, 'utf8'));
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

function saveCustomProvidersToDisk(list) {
    fs.mkdirSync(path.dirname(CUSTOM_PROVIDERS_FILE), { recursive: true });
    fs.writeFileSync(CUSTOM_PROVIDERS_FILE, JSON.stringify(list, null, 2), 'utf8');
}

// Hydrate any user-created custom MCP URL providers on startup
for (const cp of loadCustomProvidersFromDisk()) {
    if (cp?.id && !registry.has(cp.id)) {
        registry.set(cp.id, { ...cp, custom: true });
    }
}

function listProviders() {
    return Array.from(registry.values());
}

function getProvider(id) {
    if (!id) return null;
    return registry.get(String(id).toLowerCase()) || null;
}

function registerProvider(def) {
    if (!def?.id) throw new Error('Provider definition must have an "id".');
    const normalized = { ...def, id: String(def.id).toLowerCase() };
    registry.set(normalized.id, normalized);
    return normalized;
}

function addCustomProvider({
    id,
    name,
    mcpUrl,
    transport = 'http',
    authorizationUrl = '',
    tokenUrl = '',
    revokeUrl = '',
    defaultScopes = [],
    description = '',
    tokenAuthMethod = 'body',
}) {
    const cleanId = String(id || name || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    if (!cleanId) throw new Error('Provider id or name is required.');
    if (!mcpUrl) throw new Error('mcpUrl is required.');
    const parsedUrl = new URL(mcpUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        throw new Error('mcpUrl must start with http:// or https://');
    }

    const def = {
        id: cleanId,
        name: String(name || cleanId).trim(),
        category: 'Custom Remote MCP',
        description: description || `Custom remote MCP server (${parsedUrl.host})`,
        mcpUrl: parsedUrl.toString(),
        transport: ['http', 'sse'].includes(transport) ? transport : 'http',
        authType: 'oauth',
        custom: true,
        oauth: {
            authorizationUrl: String(authorizationUrl || '').trim(),
            tokenUrl: String(tokenUrl || '').trim(),
            revokeUrl: String(revokeUrl || '').trim(),
            usePkce: true,
            tokenAuthMethod,
            defaultScopes: Array.isArray(defaultScopes)
                ? defaultScopes
                : String(defaultScopes || '').split(/[\s,]+/).filter(Boolean),
        },
        capabilities: { dynamicToolDiscovery: true, multipleAccounts: true },
        setupNotes: ['Custom remote MCP URL added by user.'],
    };

    registry.set(cleanId, def);
    const saved = loadCustomProvidersFromDisk().filter(p => p.id !== cleanId);
    saved.push(def);
    saveCustomProvidersToDisk(saved);
    return def;
}

function removeCustomProvider(id) {
    const cleanId = String(id || '').trim().toLowerCase();
    const existing = registry.get(cleanId);
    if (!existing || !existing.custom) return false;
    registry.delete(cleanId);
    const next = loadCustomProvidersFromDisk().filter(p => p.id !== cleanId);
    saveCustomProvidersToDisk(next);
    return true;
}

const oauthManager = new OAuthManager({
    providerResolver: getProvider,
});

module.exports = {
    listProviders,
    getProvider,
    registerProvider,
    addCustomProvider,
    removeCustomProvider,
    discoverOAuthMetadata,
    oauthManager,
};
