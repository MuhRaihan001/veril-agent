'use strict';

const ERROR_CATALOG = {
    OAUTH_ACCESS_DENIED: {
        statusCode: 403,
        userMessage: 'Authorization was denied by the user or provider.',
        reconnectRequired: false,
    },
    OAUTH_INVALID_CLIENT: {
        statusCode: 401,
        userMessage: 'Invalid OAuth client credentials (client_id or client_secret). Verify your provider portal settings.',
        reconnectRequired: true,
    },
    OAUTH_INVALID_GRANT: {
        statusCode: 400,
        userMessage: 'Authorization code is invalid, already used, or expired. Please start the connection again.',
        reconnectRequired: true,
    },
    OAUTH_INVALID_STATE: {
        statusCode: 400,
        userMessage: 'OAuth state parameter is missing, expired, or does not match (possible CSRF). Please retry connecting.',
        reconnectRequired: false,
    },
    OAUTH_TOKEN_EXPIRED: {
        statusCode: 401,
        userMessage: 'Access token has expired and could not be refreshed automatically.',
        reconnectRequired: true,
    },
    OAUTH_INVALID_REFRESH_TOKEN: {
        statusCode: 401,
        userMessage: 'Refresh token is invalid, expired, or revoked. Please reconnect your account.',
        reconnectRequired: true,
    },
    OAUTH_AUTHORIZATION_REVOKED: {
        statusCode: 401,
        userMessage: 'Authorization has been revoked by the provider. Please reconnect your account.',
        reconnectRequired: true,
    },
    OAUTH_NETWORK_TIMEOUT: {
        statusCode: 504,
        userMessage: 'Timed out while communicating with the OAuth provider. Check network connectivity and try again.',
        reconnectRequired: false,
    },
    MCP_CONNECTION_FAILED: {
        statusCode: 502,
        userMessage: 'Failed to connect to the remote MCP server after authentication.',
        reconnectRequired: false,
    },
    UNSUPPORTED_TRANSPORT: {
        statusCode: 400,
        userMessage: 'The configured MCP transport is not supported.',
        reconnectRequired: false,
    },
    OAUTH_MISSING_SCOPE: {
        statusCode: 403,
        userMessage: 'The granted OAuth token is missing required scopes for this operation. Reconnect and approve the required permissions.',
        reconnectRequired: true,
    },
    OAUTH_PROVIDER_UNAVAILABLE: {
        statusCode: 503,
        userMessage: 'The OAuth provider is currently unavailable. Please try again later.',
        reconnectRequired: false,
    },
    OAUTH_NOT_CONFIGURED: {
        statusCode: 400,
        userMessage: 'OAuth client credentials or endpoints are not configured for this provider.',
        reconnectRequired: false,
    },
    OAUTH_NOT_CONNECTED: {
        statusCode: 401,
        userMessage: 'This account is not authenticated yet. Connect via OAuth first.',
        reconnectRequired: true,
    },
    OAUTH_ENCRYPTION_KEY_ERROR: {
        statusCode: 500,
        userMessage: 'Credential encryption key is missing or does not match the encrypted token store.',
        reconnectRequired: false,
    },
};

/** Strip bearer tokens, secrets, and auth codes before logging or returning error strings. */
function redactSecrets(text) {
    return String(text || '')
        .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
        .replace(/((?:access_token|refresh_token|client_secret|id_token|code)["']?\s*[:=]\s*["']?)[^"',&\s}]+/gi, '$1[REDACTED]');
}

class OAuthError extends Error {
    constructor(code, detail = '', opts = {}) {
        const meta = ERROR_CATALOG[code] || {
            statusCode: 500,
            userMessage: 'An OAuth error occurred.',
            reconnectRequired: false,
        };
        const safeDetail = redactSecrets(detail);
        super(safeDetail ? `${meta.userMessage} (${safeDetail})` : meta.userMessage);
        this.name = 'OAuthError';
        this.code = code;
        this.userMessage = opts.userMessage || meta.userMessage;
        this.detail = safeDetail;
        this.statusCode = opts.statusCode || meta.statusCode;
        this.reconnectRequired = opts.reconnectRequired ?? meta.reconnectRequired;
        this.providerId = opts.providerId || null;
        this.accountId = opts.accountId || null;
    }

    toJSON() {
        return {
            code: this.code,
            error: this.userMessage,
            detail: this.detail || undefined,
            reconnectRequired: this.reconnectRequired,
            providerId: this.providerId || undefined,
            accountId: this.accountId || undefined,
        };
    }
}

/** Map standard RFC 6749 OAuth error codes from token/auth responses into OAuthError. */
function mapProviderError(oauthError, description = '', httpStatus = 400, ctx = {}) {
    const err = String(oauthError || '').toLowerCase();
    const desc = redactSecrets(description || '');
    if (err === 'access_denied') return new OAuthError('OAUTH_ACCESS_DENIED', desc, ctx);
    if (err === 'invalid_client' || err === 'unauthorized_client') return new OAuthError('OAUTH_INVALID_CLIENT', desc, ctx);
    if (err === 'invalid_grant') {
        const isRefresh = ctx.isRefresh || /refresh|revok|expir/i.test(desc);
        return new OAuthError(isRefresh ? 'OAUTH_INVALID_REFRESH_TOKEN' : 'OAUTH_INVALID_GRANT', desc, ctx);
    }
    if (err === 'invalid_scope' || err === 'insufficient_scope') return new OAuthError('OAUTH_MISSING_SCOPE', desc, ctx);
    if (httpStatus >= 500) return new OAuthError('OAUTH_PROVIDER_UNAVAILABLE', desc || `HTTP ${httpStatus}`, ctx);
    if (httpStatus === 401) return new OAuthError('OAUTH_AUTHORIZATION_REVOKED', desc || 'HTTP 401', ctx);
    return new OAuthError(ctx.fallbackCode || 'OAUTH_INVALID_GRANT', desc || err || `HTTP ${httpStatus}`, ctx);
}

module.exports = { OAuthError, ERROR_CATALOG, redactSecrets, mapProviderError };
