'use strict';

/**
 * Generic OAuth 2.0 Manager for HAN Autonomous MCP Infrastructure.
 * Provider-agnostic: resolves provider definitions via a pluggable resolver,
 * handles PKCE S256, CSRF state, encrypted multi-account token storage,
 * automatic refresh, and revocation.
 */
const { OAuthError, mapProviderError } = require('./errors');
const { TokenStore } = require('./token-store');
const {
    generateCodeVerifier,
    generateCodeChallenge,
    PendingAuthStore,
    buildAuthorizationUrl,
    exchangeCodeForToken,
} = require('./authorization');
const { TokenRefresher } = require('./token-refresh');

class OAuthManager {
    constructor({
        tokenStore = new TokenStore(),
        providerResolver = null,
        fetchImpl = fetch,
        defaultRedirectUri = null,
        refreshBufferMs,
        stateTtlMs,
    } = {}) {
        this.tokenStore = tokenStore;
        this.providerResolver = providerResolver;
        this.fetchImpl = fetchImpl;
        this.defaultRedirectUri = defaultRedirectUri;
        this.pending = new PendingAuthStore(stateTtlMs);
        this.refresher = new TokenRefresher({ tokenStore: this.tokenStore, fetchImpl, refreshBufferMs });
    }

    setProviderResolver(fn) {
        this.providerResolver = fn;
    }

    _resolveProvider(providerId, overrides = {}) {
        const base = typeof this.providerResolver === 'function'
            ? (this.providerResolver(providerId) || {})
            : {};
        const storedClient = this.tokenStore.getClientConfig(providerId) || {};
        const port = process.env.PORT || 3000;
        const fallbackRedirect = this.defaultRedirectUri || `http://localhost:${port}/api/oauth/callback`;

        const oauth = base.oauth || {};
        const envClientId = oauth.envClientId ? process.env[oauth.envClientId] : '';
        const envClientSecret = oauth.envClientSecret ? process.env[oauth.envClientSecret] : '';

        // Optional shared OAuth client fallback (e.g. Google Calendar reusing Gmail's Google OAuth app credentials)
        let sharedClient = {};
        if (!storedClient.clientId && Array.isArray(oauth.sharedClientFallback)) {
            for (const fallbackId of oauth.sharedClientFallback) {
                const candidate = this.tokenStore.getClientConfig(fallbackId);
                if (candidate && candidate.clientId) {
                    sharedClient = candidate;
                    break;
                }
            }
        }

        return {
            id: String(providerId || base.id || '').toLowerCase(),
            name: base.name || providerId,
            mcpUrl: overrides.mcpUrl || storedClient.mcpUrl || base.mcpUrl || '',
            transport: overrides.transport || base.transport || 'http',
            authorizationUrl: overrides.authorizationUrl || storedClient.authorizationUrl || oauth.authorizationUrl || '',
            tokenUrl: overrides.tokenUrl || storedClient.tokenUrl || oauth.tokenUrl || '',
            refreshUrl: overrides.refreshUrl || oauth.refreshUrl || '',
            revokeUrl: overrides.revokeUrl || oauth.revokeUrl || '',
            clientId: overrides.clientId || storedClient.clientId || sharedClient.clientId || envClientId || '',
            clientSecret: overrides.clientSecret || storedClient.clientSecret || sharedClient.clientSecret || envClientSecret || '',
            redirectUri: overrides.redirectUri || storedClient.redirectUri || oauth.defaultRedirectUri || fallbackRedirect,
            scopes: overrides.scopes || storedClient.scopes || oauth.defaultScopes || [],
            usePkce: overrides.usePkce !== undefined ? Boolean(overrides.usePkce) : (oauth.usePkce !== false),
            tokenAuthMethod: overrides.tokenAuthMethod || oauth.tokenAuthMethod || 'body',
            extraAuthParams: { ...(oauth.extraAuthParams || {}), ...(overrides.extraAuthParams || {}) },
        };
    }

    /** Begin OAuth 2.0 Authorization Code + PKCE S256 flow. */
    startAuthorization({ providerId, accountId = 'default', label = '', mcpServerName = '', overrides = {} }) {
        const resolved = this._resolveProvider(providerId, overrides);
        if (!resolved.authorizationUrl || !resolved.tokenUrl) {
            throw new OAuthError(
                'OAUTH_NOT_CONFIGURED',
                `Provider "${providerId}" is missing authorizationUrl or tokenUrl.`,
                { providerId }
            );
        }
        if (!resolved.clientId) {
            throw new OAuthError(
                'OAUTH_NOT_CONFIGURED',
                `Provider "${providerId}" requires an OAuth Client ID. Configure it in Integration Catalog or CLI.`,
                { providerId }
            );
        }

        const codeVerifier = resolved.usePkce ? generateCodeVerifier() : '';
        const codeChallenge = resolved.usePkce ? generateCodeChallenge(codeVerifier) : '';

        const session = this.pending.create({
            providerId: resolved.id,
            accountId: String(accountId || 'default').trim(),
            label: String(label || accountId || 'default').trim(),
            mcpServerName: mcpServerName || null,
            codeVerifier,
            redirectUri: resolved.redirectUri,
            tokenUrl: resolved.tokenUrl,
            clientId: resolved.clientId,
            clientSecret: resolved.clientSecret,
            tokenAuthMethod: resolved.tokenAuthMethod,
            scopes: resolved.scopes,
        });

        const authUrl = buildAuthorizationUrl({
            authorizationUrl: resolved.authorizationUrl,
            clientId: resolved.clientId,
            redirectUri: resolved.redirectUri,
            scopes: resolved.scopes,
            state: session.state,
            codeChallenge,
            usePkce: resolved.usePkce,
            extraParams: resolved.extraAuthParams,
        });

        return {
            authUrl,
            state: session.state,
            providerId: resolved.id,
            accountId: session.accountId,
            redirectUri: resolved.redirectUri,
            expiresAt: new Date(session.expiresAt).toISOString(),
        };
    }

    /** Handle OAuth callback query params (`code`, `state`, or `error`). */
    async handleCallback({ code, state, error, error_description } = {}) {
        if (error) {
            // Still consume state if present so it can't be replayed
            try { if (state) this.pending.consume(state); } catch { /* ignore */ }
            throw mapProviderError(error, error_description || '');
        }

        const session = this.pending.consume(state);
        if (!code) {
            throw new OAuthError('OAUTH_INVALID_GRANT', 'Callback did not include an authorization code.', {
                providerId: session.providerId,
                accountId: session.accountId,
            });
        }

        const tokenJson = await exchangeCodeForToken({
            tokenUrl: session.tokenUrl,
            clientId: session.clientId,
            clientSecret: session.clientSecret,
            redirectUri: session.redirectUri,
            code,
            codeVerifier: session.codeVerifier,
            tokenAuthMethod: session.tokenAuthMethod,
            fetchImpl: this.fetchImpl,
            providerId: session.providerId,
            accountId: session.accountId,
        });

        const scopeStr = tokenJson.scope
            || (Array.isArray(session.scopes) ? session.scopes.join(' ') : String(session.scopes || ''));

        const saved = this.tokenStore.saveToken(session.providerId, session.accountId, {
            ...tokenJson,
            scope: scopeStr,
            label: session.label,
            mcpServerName: session.mcpServerName,
            status: 'connected',
            lastError: null,
        });

        return {
            ...saved,
            mcpServerName: session.mcpServerName,
        };
    }

    /** Return a valid access token for MCP requests, auto-refreshing if near expiry. */
    async getValidAccessToken(providerId, accountId = 'default', overrides = {}) {
        let record = this.tokenStore.getToken(providerId, accountId);
        if (!record) {
            throw new OAuthError('OAUTH_NOT_CONNECTED', `No OAuth token stored for ${providerId} (${accountId}).`, {
                providerId,
                accountId,
            });
        }

        if (this.refresher.needsRefresh(record)) {
            record = await this.forceRefresh(providerId, accountId, overrides);
        }

        return {
            accessToken: record.accessToken,
            tokenType: record.tokenType || 'Bearer',
            scope: record.scope || '',
        };
    }

    /** Force a refresh (e.g. after receiving HTTP 401 from an MCP server). */
    async forceRefresh(providerId, accountId = 'default', overrides = {}) {
        const resolved = this._resolveProvider(providerId, overrides);
        return this.refresher.refresh({
            providerId: resolved.id,
            accountId,
            tokenUrl: resolved.tokenUrl,
            refreshUrl: resolved.refreshUrl,
            clientId: resolved.clientId,
            clientSecret: resolved.clientSecret,
            tokenAuthMethod: resolved.tokenAuthMethod,
        });
    }

    /** Disconnect an account (optionally calling the provider's revocation endpoint) and delete stored tokens. */
    async disconnect(providerId, accountId = 'default', { revoke = true, overrides = {} } = {}) {
        const record = this.tokenStore.getToken(providerId, accountId);
        let revokedRemotely = false;

        if (revoke && record) {
            const resolved = this._resolveProvider(providerId, overrides);
            if (resolved.revokeUrl && (record.refreshToken || record.accessToken)) {
                try {
                    const body = new URLSearchParams();
                    body.set('token', record.refreshToken || record.accessToken);
                    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
                    if (resolved.tokenAuthMethod === 'basic' && resolved.clientSecret) {
                        headers.Authorization = `Basic ${Buffer.from(`${resolved.clientId}:${resolved.clientSecret}`).toString('base64')}`;
                    } else if (resolved.clientId) {
                        body.set('client_id', resolved.clientId);
                        if (resolved.clientSecret) body.set('client_secret', resolved.clientSecret);
                    }
                    const res = await this.fetchImpl(resolved.revokeUrl, { method: 'POST', headers, body: body.toString() });
                    revokedRemotely = res.ok;
                } catch {
                    revokedRemotely = false;
                }
            }
        }

        const removed = this.tokenStore.deleteToken(providerId, accountId);
        return { removed, revokedRemotely, providerId, accountId };
    }

    getConnectionStatus(providerId, accountId = 'default') {
        const rec = this.tokenStore.getToken(providerId, accountId);
        return rec ? this.tokenStore.toPublicRecord(rec) : {
            providerId: String(providerId).toLowerCase(),
            accountId,
            status: 'disconnected',
            hasAccessToken: false,
            hasRefreshToken: false,
            scopes: [],
        };
    }

    listConnections(providerId = null) {
        return this.tokenStore.listPublic(providerId);
    }

    saveClientConfig(providerId, cfg) {
        return this.tokenStore.saveClientConfig(providerId, cfg);
    }

    getPublicClientConfig(providerId) {
        const resolved = this._resolveProvider(providerId);
        const stored = this.tokenStore.toPublicClient(this.tokenStore.getClientConfig(providerId));
        return {
            providerId: resolved.id,
            clientId: resolved.clientId || '',
            hasClientSecret: Boolean(resolved.clientSecret),
            redirectUri: resolved.redirectUri,
            scopes: resolved.scopes,
            authorizationUrl: resolved.authorizationUrl,
            tokenUrl: resolved.tokenUrl,
            mcpUrl: resolved.mcpUrl,
            configured: Boolean(resolved.clientId && resolved.authorizationUrl && resolved.tokenUrl),
            stored: Boolean(stored),
        };
    }
}

/**
 * Probe a remote MCP URL for standard OAuth 2.0 discovery metadata
 * (RFC 9728 /.well-known/oauth-protected-resource & RFC 8414 /.well-known/oauth-authorization-server).
 */
async function discoverOAuthMetadata(mcpUrl, { fetchImpl = fetch, timeoutMs = 6000 } = {}) {
    const parsed = new URL(String(mcpUrl || '').trim());
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('MCP URL must start with http:// or https://');
    }
    const origin = parsed.origin;
    const fetchJson = async (url) => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
            if (!res.ok) return null;
            return await res.json();
        } catch {
            return null;
        } finally {
            clearTimeout(t);
        }
    };

    // 1. Try RFC 9728 protected resource metadata
    const prm = await fetchJson(`${origin}/.well-known/oauth-protected-resource`);
    let authServerOrigin = origin;
    let scopesSupported = [];
    if (prm) {
        if (Array.isArray(prm.authorization_servers) && prm.authorization_servers[0]) {
            try { authServerOrigin = new URL(prm.authorization_servers[0]).origin; } catch { /* keep */ }
        }
        if (Array.isArray(prm.scopes_supported)) scopesSupported = prm.scopes_supported;
    }

    // 2. Try RFC 8414 authorization server metadata
    const asMeta = await fetchJson(`${authServerOrigin}/.well-known/oauth-authorization-server`)
        || await fetchJson(`${authServerOrigin}/.well-known/openid-configuration`);

    if (!asMeta && !prm) {
        return {
            url: parsed.toString(),
            oauthDetected: false,
            recommendedTransport: parsed.pathname.toLowerCase().includes('sse') ? 'sse' : 'http',
            message: 'No OAuth .well-known metadata found. You can connect directly with HTTP/SSE (no auth or static Authorization header), or enter OAuth endpoints manually.',
        };
    }

    return {
        url: parsed.toString(),
        oauthDetected: Boolean(asMeta?.authorization_endpoint && asMeta?.token_endpoint),
        recommendedTransport: parsed.pathname.toLowerCase().includes('sse') ? 'sse' : 'http',
        authorizationUrl: asMeta?.authorization_endpoint || '',
        tokenUrl: asMeta?.token_endpoint || '',
        revokeUrl: asMeta?.revocation_endpoint || '',
        registrationUrl: asMeta?.registration_endpoint || '',
        scopesSupported: scopesSupported.length ? scopesSupported : (asMeta?.scopes_supported || []),
        pkceSupported: Array.isArray(asMeta?.code_challenge_methods_supported)
            ? asMeta.code_challenge_methods_supported.includes('S256')
            : true,
    };
}

module.exports = { OAuthManager, discoverOAuthMetadata };
