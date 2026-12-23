'use strict';

const { defaultRegistry, ToolRegistry } = require('../agents/tools/registry');
const store = require('./config-store');
const { oauthManager: defaultOAuthManager } = require('./providers');
const { OAuthError, redactSecrets } = require('./oauth/errors');

const READ_HINT = /^(get|list|read|search|find|fetch|describe|show|check|query|inspect|view|status)/i;
const DEFAULT_TIMEOUT_MS = 30000;

function inferRiskLevel(toolName, serverConfig) {
    if (serverConfig?.defaultRiskLevel) return serverConfig.defaultRiskLevel;
    return READ_HINT.test(toolName) ? 'read' : 'write';
}

function sanitizeToolName(serverName, toolName) {
    const clean = `${serverName}__${toolName}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    return `mcp__${clean}`.slice(0, 64);
}

function withTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
        }),
    ]).finally(() => clearTimeout(timer));
}

let sdkCache = null;
async function loadSdk() {
    if (sdkCache) return sdkCache;
    const [{ Client }, { StdioClientTransport }] = await Promise.all([
        import('@modelcontextprotocol/sdk/client/index.js'),
        import('@modelcontextprotocol/sdk/client/stdio.js'),
    ]);
    let StreamableHTTPClientTransport = null;
    let SSEClientTransport = null;
    try { ({ StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')); } catch { /* optional */ }
    try { ({ SSEClientTransport } = await import('@modelcontextprotocol/sdk/client/sse.js')); } catch { /* optional */ }
    sdkCache = { Client, StdioClientTransport, StreamableHTTPClientTransport, SSEClientTransport };
    return sdkCache;
}

class MCPManager {
    constructor(registry = defaultRegistry, { quiet = false, oauthManager = defaultOAuthManager, fetchImpl = fetch } = {}) {
        this.registry = registry;
        this.quiet = quiet; // quiet=true → pipe stderr of stdio servers (CLI-friendly)
        this.oauthManager = oauthManager;
        this.fetchImpl = fetchImpl;
        this.connections = new Map(); // name -> { client, transport, config, tools, toolDetails, status, error, connectedAt }
    }

    /**
     * Build an OAuth-aware fetch wrapper for remote HTTP/SSE MCP transports.
     * Injects fresh Bearer token on every request and retries once on HTTP 401 after refresh.
     */
    _createOAuthFetch(authCfg) {
        const { providerId, accountId = 'default' } = authCfg;
        const baseFetch = this.fetchImpl;
        const oauth = this.oauthManager;

        return async (url, init = {}) => {
            const { accessToken, tokenType } = await oauth.getValidAccessToken(providerId, accountId);
            const headers = new Headers(init.headers || {});
            headers.set('Authorization', `${tokenType || 'Bearer'} ${accessToken}`);

            let res = await baseFetch(url, { ...init, headers });

            if (res.status === 401) {
                const refreshed = await oauth.forceRefresh(providerId, accountId);
                const retryHeaders = new Headers(init.headers || {});
                retryHeaders.set('Authorization', `${refreshed.tokenType || 'Bearer'} ${refreshed.accessToken}`);
                res = await baseFetch(url, { ...init, headers: retryHeaders });
            }
            return res;
        };
    }

    async _loadSdk() {
        return loadSdk();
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
            const { Client, StdioClientTransport, StreamableHTTPClientTransport, SSEClientTransport } = await this._loadSdk();
            const transportKind = store.detectTransport(serverConfig);

            const isOAuth = serverConfig.auth?.type === 'oauth';

            let transport;
            if (transportKind === 'stdio') {
                if (isOAuth) {
                    throw new OAuthError('UNSUPPORTED_TRANSPORT', 'OAuth 2.0 Bearer auth requires http or sse transport, not stdio.');
                }
                if (!serverConfig.command) throw new Error(`MCP server "${name}" has no "command".`);
                transport = new StdioClientTransport({
                    command: serverConfig.command,
                    args: Array.isArray(serverConfig.args) ? serverConfig.args : [],
                    env: { ...process.env, ...(serverConfig.env || {}) },
                    ...(serverConfig.cwd ? { cwd: serverConfig.cwd } : {}),
                    stderr: 'pipe',
                });
                const errStream = transport.stderr;
                if (errStream) {
                    errStream.on('data', (d) => {
                        const text = d.toString();
                        entry.stderrTail = (entry.stderrTail + text).slice(-1500);
                        if (!this.quiet) process.stderr.write(`[mcp:${name}] ${text}`);
                    });
                }
            } else {
                const url = new URL(serverConfig.url);
                const opts = {};
                if (serverConfig.headers && Object.keys(serverConfig.headers).length) {
                    opts.requestInit = { headers: serverConfig.headers };
                }

                if (isOAuth) {
                    // Pre-validate / auto-refresh token before opening the MCP session
                    await this.oauthManager.getValidAccessToken(
                        serverConfig.auth.providerId,
                        serverConfig.auth.accountId || 'default'
                    );
                    opts.fetch = this._createOAuthFetch(serverConfig.auth);
                }

                const finalOpts = Object.keys(opts).length ? opts : undefined;
                if (transportKind === 'sse' && SSEClientTransport) {
                    transport = new SSEClientTransport(url, finalOpts);
                } else if (StreamableHTTPClientTransport) {
                    transport = new StreamableHTTPClientTransport(url, finalOpts);
                } else if (SSEClientTransport) {
                    transport = new SSEClientTransport(url, finalOpts);
                } else {
                    throw new OAuthError('UNSUPPORTED_TRANSPORT', 'No HTTP/SSE MCP transport available in installed SDK.');
                }
            }

            const client = new Client({ name: 'han-agent-autonomous', version: '2.0.0' }, { capabilities: {} });
            entry.client = client;
            entry.transport = transport;

            const timeoutMs = Number(serverConfig.timeoutMs) || DEFAULT_TIMEOUT_MS;
            await withTimeout(client.connect(transport), timeoutMs, `Connecting to "${name}"`);
            const listed = await withTimeout(client.listTools(), timeoutMs, `Listing tools of "${name}"`);
            const remoteTools = Array.isArray(listed?.tools) ? listed.tools : [];

            // Stale check: a newer connect/disconnect for this name may have replaced us.
            if (this.connections.get(name) !== entry) {
                try { await client.close(); } catch { /* ignore */ }
                return { name, status: 'cancelled', tools: [] };
            }

            const registeredNames = [];
            const toolDetails = [];
            for (const rt of remoteTools) {
                const localName = sanitizeToolName(name, rt.name);
                const riskLevel = inferRiskLevel(rt.name, serverConfig);
                registeredNames.push(localName);
                toolDetails.push({ name: rt.name, localName, description: rt.description || '', riskLevel });

                this.registry.register({
                    name: localName,
                    description: `[MCP:${name}] ${rt.description || rt.name}`.slice(0, 1024),
                    inputSchema: rt.inputSchema || { type: 'object', properties: {} },
                    riskLevel,
                    source: `mcp:${name}`,
                    handler: async (args) => {
                        const result = await client.callTool({ name: rt.name, arguments: args || {} });
                        if (result?.isError) {
                            const errText = (result.content || []).map(c => c.text || JSON.stringify(c)).join('\n');
                            throw new Error(errText || `MCP tool ${rt.name} failed`);
                        }
                        return result?.content ?? result;
                    },
                });
            }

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
            this.connections.delete(name); // delete first so in-flight connects detect staleness
            try { await existing.client?.close(); } catch { /* ignore */ }
            try { await existing.transport?.close(); } catch { /* ignore */ }
        }
        this.registry.unregisterBySource(`mcp:${name}`);
    }

    /** Connect (or disconnect, if disabled/removed) a single server using the current config.json. */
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
        // Drop connections for servers that no longer exist in config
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

    /** Config (masked) merged with live connection status — what UIs should display. */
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

/**
 * Try a server config in isolation (separate registry), list its tools, then disconnect.
 * Used by "Test connection" in both web UI and CLI.
 */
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
