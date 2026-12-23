'use strict';

/**
 * Automatic OAuth 2.0 token refresh with in-flight deduplication and
 * safe handling of expired / revoked refresh tokens.
 */
const { OAuthError, mapProviderError } = require('./errors');

const DEFAULT_REFRESH_BUFFER_MS = 120 * 1000; // refresh 2 minutes before expiry
const DEFAULT_HTTP_TIMEOUT_MS = 15000;

class TokenRefresher {
    constructor({ tokenStore, fetchImpl = fetch, refreshBufferMs = DEFAULT_REFRESH_BUFFER_MS } = {}) {
        this.tokenStore = tokenStore;
        this.fetchImpl = fetchImpl;
        this.refreshBufferMs = refreshBufferMs;
        this.inflight = new Map(); // key -> Promise<record>
    }

    needsRefresh(record) {
        if (!record || !record.accessToken) return true;
        if (!record.expiresAt) return false;
        return Date.now() >= (record.expiresAt - this.refreshBufferMs);
    }

    async refresh({ providerId, accountId = 'default', tokenUrl, refreshUrl, clientId, clientSecret = '', tokenAuthMethod = 'body', timeoutMs = DEFAULT_HTTP_TIMEOUT_MS }) {
        const key = `${String(providerId).toLowerCase()}::${accountId}`;
        if (this.inflight.has(key)) {
            return this.inflight.get(key);
        }

        const work = this._doRefresh({
            providerId,
            accountId,
            endpoint: refreshUrl || tokenUrl,
            clientId,
            clientSecret,
            tokenAuthMethod,
            timeoutMs,
        }).finally(() => {
            this.inflight.delete(key);
        });

        this.inflight.set(key, work);
        return work;
    }

    async _doRefresh({ providerId, accountId, endpoint, clientId, clientSecret, tokenAuthMethod, timeoutMs }) {
        const current = this.tokenStore.getToken(providerId, accountId);
        if (!current) {
            throw new OAuthError('OAUTH_NOT_CONNECTED', 'No stored token for this account.', { providerId, accountId });
        }
        if (!current.refreshToken) {
            this.tokenStore.updateTokenStatus(providerId, accountId, {
                status: 'reconnect_required',
                lastError: 'Access token expired and no refresh token is available.',
            });
            throw new OAuthError('OAUTH_TOKEN_EXPIRED', 'No refresh_token available.', { providerId, accountId });
        }
        if (!endpoint) {
            throw new OAuthError('OAUTH_NOT_CONFIGURED', 'Missing tokenUrl/refreshUrl for refresh.', { providerId, accountId });
        }

        const body = new URLSearchParams();
        body.set('grant_type', 'refresh_token');
        body.set('refresh_token', current.refreshToken);

        const headers = {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Accept': 'application/json',
        };

        if (tokenAuthMethod === 'basic' && clientSecret) {
            const creds = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
            headers.Authorization = `Basic ${creds}`;
        } else {
            if (clientId) body.set('client_id', clientId);
            if (clientSecret) body.set('client_secret', clientSecret);
        }

        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        let res;
        try {
            res = await this.fetchImpl(endpoint, { method: 'POST', headers, body: body.toString(), signal: ctrl.signal });
        } catch (err) {
            if (err.name === 'AbortError') {
                throw new OAuthError('OAUTH_NETWORK_TIMEOUT', `Token refresh timed out after ${timeoutMs}ms`, { providerId, accountId });
            }
            throw new OAuthError('OAUTH_PROVIDER_UNAVAILABLE', err.message, { providerId, accountId });
        } finally {
            clearTimeout(timer);
        }

        const rawText = await res.text();
        let json = {};
        try { json = rawText ? JSON.parse(rawText) : {}; } catch { json = { error_description: rawText.slice(0, 300) }; }

        if (!res.ok || json.error) {
            const mapped = mapProviderError(json.error, json.error_description || json.message || rawText.slice(0, 200), res.status, {
                providerId,
                accountId,
                isRefresh: true,
                fallbackCode: 'OAUTH_INVALID_REFRESH_TOKEN',
            });
            if (mapped.reconnectRequired) {
                this.tokenStore.updateTokenStatus(providerId, accountId, {
                    status: 'reconnect_required',
                    lastError: mapped.userMessage,
                });
            }
            throw mapped;
        }

        if (!json.access_token) {
            throw new OAuthError('OAUTH_INVALID_REFRESH_TOKEN', 'Refresh response missing access_token.', { providerId, accountId });
        }

        this.tokenStore.saveToken(providerId, accountId, {
            ...json,
            // Preserve existing refresh_token if provider does not rotate it
            refresh_token: json.refresh_token || current.refreshToken,
            status: 'connected',
            lastError: null,
        });

        return this.tokenStore.getToken(providerId, accountId);
    }
}

module.exports = { TokenRefresher, DEFAULT_REFRESH_BUFFER_MS };
