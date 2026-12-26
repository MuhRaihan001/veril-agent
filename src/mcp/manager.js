'use strict';

const { defaultRegistry, ToolRegistry } = require('../agents/tools/registry');
const store = require('./config-store');
const { oauthManager: defaultOAuthManager } = require('./providers');
const { OAuthError, redactSecrets } = require('./oauth/errors');
const { loadSdk } = require('./transports/sdk-loader');
const { createStdioTransport } = require('./transports/stdio');
const { createHttpTransport, createOAuthFetch } = require('./transports/http');
const { createSseTransport } = require('./transports/sse');
const { registerMcpTools } = require('./tool-registration');

const DEFAULT_TIMEOUT_MS = 15000;

function withTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
        }),
    ]).finally(() => clearTimeout(timer));
}

class MCPManager {
    constructor(registry = defaultRegistry, { quiet = false, oauthManager = defaultOAuthManager, fetchImpl = fetch } = {}) {
        this.registry = registry;
        this.quiet = quiet;
        this.oauthManager = oauthManager;
        this.fetchImpl = fetchImpl;
        this.connections = new Map();
    }

    _createOAuthFetch(authCfg) {
        return createOAuthFetch(authCfg, { oauthManager: this.oauthManager, fetchImpl: this.fetchImpl });
    }

    async _loadSdk() {
        return loadSdk();
    }

    async _createTransport(name, serverConfig, sdk, entry) {
        const transportKind = store.detectTransport(serverConfig);
        if (transportKind === 'stdio') {
            return createStdioTransport(name, serverConfig, sdk, { entry, quiet: this.quiet });
        }
        const ctx = { oauthManager: this.oauthManager, fetchImpl: this.fetchImpl };
        if (transportKind === 'sse') {
            return createSseTransport(serverConfig, sdk, ctx);
        }
        return createHttpTransport(serverConfig, sdk, ctx);
    }

    async connectServer(name, serverConfig) {
        if (!serverConfig) {
            this.connections.set(name, { status: 'error', tools: [], toolDetails: [], error: 'No config' });
            return { name, status: 'error', error: 'No config', tools: [] };
        }
        if (serverConfig.enabled === false) {
            await this.disconnectServer(name);
            this.connections.set(name, { status: 'disabled', tools: [], toolDetails: [], config: serverConfig });
            return { name, status: 'disabled', tools: [] };
        }

        await this.disconnectServer(name);

        const entry = { status: 'connecting', tools: [], toolDetails: [], config: serverConfig, error: null, stderrTail: '' };
        this.connections.set(name, entry);

        try {
            const sdk = await this._loadSdk();
            const transport = await this._createTransport(name, serverConfig, sdk, entry);
            const client = new sdk.Client({ name: 'han-agent-autonomous', version: '2.0.0' }, { capabilities: {} });
            entry.client = client;
            entry.transport = transport;

            const timeoutMs = Number(serverConfig.timeoutMs) || DEFAULT_TIMEOUT_MS;
            await withTimeout(client.connect(transport), timeoutMs, `Connecting to "${name}"`);
            const listed = await withTimeout(client.listTools(), timeoutMs, `Listing tools of "${name}"`);
            const remoteTools = Array.isArray(listed?.tools) ? listed.tools : [];

            if (this.connections.get(name) !== entry) {
                try { await client.close(); } catch { /* ignore */ }
                return { name, status: 'cancelled', tools: [] };
            }

            const { registeredNames, toolDetails } = registerMcpTools({
                registry: this.registry,
                client,
                serverName: name,
                serverConfig,
                remoteTools,
            });

            Object.assign(entry, {
                tools: registeredNames,
                toolDetails,
                status: 'connected',
                error: null,
                connectedAt: new Date().toISOString(),
            });
            return { name, status: 'connected', tools: registeredNames, toolDetails };
        } catch (err) {
            const tail = entry.stderrTail ? `\n--- server stderr ---\n${entry.stderrTail.trim()}` : '';
            const message = redactSecrets(`${err.message}${tail}`);
            const isAuthRequired = err instanceof OAuthError && err.reconnectRequired;
            const status = isAuthRequired ? 'auth_required' : 'error';
            try { await entry.client?.close(); } catch { /* ignore */ }
            try { await entry.transport?.close(); } catch { /* ignore */ }
            this.registry.unregisterBySource(`mcp:${name}`);
            if (this.connections.get(name) === entry) {
                Object.assign(entry, { status, error: message, errorCode: err.code || null, client: null, transport: null });
            }
            return { name, status, error: message, errorCode: err.code || null, reconnectRequired: isAuthRequired, tools: [] };
        }
    }

    async disconnectServer(name) {
        const existing = this.connections.get(name);
        if (existing) {
            this.connections.delete(name);
            try { await existing.client?.close(); } catch { /* ignore */ }
            try { await existing.transport?.close(); } catch { /* ignore */ }
        }
        this.registry.unregisterBySource(`mcp:${name}`);
    }

    async syncServer(name) {
        const cfg = store.getServerRaw(name);
        if (!cfg) {
            await this.disconnectServer(name);
            return { name, status: 'removed', tools: [] };
        }
        return this.connectServer(name, cfg);
    }

    async connectAllFromConfig() {
        const servers = store.getAllRaw();
        for (const name of Array.from(this.connections.keys())) {
            if (!servers[name]) await this.disconnectServer(name);
        }
        return Promise.all(Object.entries(servers).map(([name, cfg]) => this.connectServer(name, cfg)));
    }

    async disconnectAll() {
        for (const name of Array.from(this.connections.keys())) {
            await this.disconnectServer(name);
        }
    }

    getStatus() {
        return Array.from(this.connections.entries()).map(([name, info]) => ({
            name,
            status: info.status,
            toolCount: (info.tools || []).length,
            tools: info.tools || [],
            toolDetails: info.toolDetails || [],
            error: info.error || null,
            connectedAt: info.connectedAt || null,
        }));
    }

    getOverview() {
        const live = new Map(this.getStatus().map(s => [s.name, s]));
        return store.listServers().map(pub => {
            const st = live.get(pub.name);
            const authStatus = pub.auth?.type === 'oauth' && this.oauthManager
                ? this.oauthManager.getConnectionStatus(pub.auth.providerId, pub.auth.accountId)
                : null;
            return {
                ...pub,
                status: st?.status || (pub.enabled ? 'not_connected' : 'disabled'),
                toolCount: st?.toolCount || 0,
                toolDetails: st?.toolDetails || [],
                error: st?.error || null,
                connectedAt: st?.connectedAt || null,
                authStatus,
            };
        });
    }
}

async function testServerConfig(serverConfig, { quiet = true } = {}) {
    const mgr = new MCPManager(new ToolRegistry(), { quiet });
    const started = Date.now();
    try {
        const res = await mgr.connectServer('__test__', { ...serverConfig, enabled: true });
        return {
            ok: res.status === 'connected',
            status: res.status,
            error: res.error || null,
            tools: (res.toolDetails || []).map(t => ({ name: t.name, description: t.description, riskLevel: t.riskLevel })),
            durationMs: Date.now() - started,
        };
    } finally {
        await mgr.disconnectAll();
    }
}

const mcpManager = new MCPManager();

module.exports = { MCPManager, mcpManager, testServerConfig, withTimeout };
