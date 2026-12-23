'use strict';

/**
 * OAuth 2.0 Authorization Code Flow + PKCE (S256) + CSRF State management.
 */
const crypto = require('crypto');
const { OAuthError, mapProviderError } = require('./errors');

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const DEFAULT_HTTP_TIMEOUT_MS = 15000;

function base64Url(buf) {
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** Generate RFC 7636 PKCE code_verifier (43-128 URL-safe chars). */
function generateCodeVerifier(bytes = 48) {
    return base64Url(crypto.randomBytes(bytes));
}

/** Derive RFC 7636 PKCE S256 code_challenge from verifier. */
function generateCodeChallenge(verifier) {
    return base64Url(crypto.createHash('sha256').update(String(verifier)).digest());
}

/** Verify a PKCE S256 verifier against a challenge (timing-safe). */
function verifyCodeChallenge(verifier, challenge) {
    const computed = Buffer.from(generateCodeChallenge(verifier));
    const expected = Buffer.from(String(challenge || ''));
    return computed.length === expected.length && crypto.timingSafeEqual(computed, expected);
}

function generateState() {
    return base64Url(crypto.randomBytes(24));
}

class PendingAuthStore {
    constructor(ttlMs = STATE_TTL_MS) {
        this.ttlMs = ttlMs;
        this.sessions = new Map();
    }

    create(payload) {
        this._prune();
        const state = generateState();
        const now = Date.now();
        const session = {
            ...payload,
            state,
            createdAt: now,
            expiresAt: now + this.ttlMs,
        };
        this.sessions.set(state, session);
        return session;
    }

    /** Consume a state token exactly once (prevents CSRF & replay). */
    consume(state) {
        this._prune();
        const key = String(state || '').trim();
        if (!key || !this.sessions.has(key)) {
            throw new OAuthError('OAUTH_INVALID_STATE', 'State is unknown, already consumed, or expired.');
        }
        const session = this.sessions.get(key);
        this.sessions.delete(key);
        if (Date.now() > session.expiresAt) {
            throw new OAuthError('OAUTH_INVALID_STATE', 'Authorization session expired.');
        }
        return session;
    }

    peek(state) {
        this._prune();
        return this.sessions.get(String(state || '')) || null;
    }

    _prune() {
        const now = Date.now();
        for (const [k, v] of this.sessions.entries()) {
            if (now > v.expiresAt) this.sessions.delete(k);
        }
    }
}

/** Build a standards-compliant OAuth 2.0 + PKCE S256 authorization URL. */
function buildAuthorizationUrl({
    authorizationUrl,
    clientId,
    redirectUri,
    scopes = [],
    state,
    codeChallenge,
    usePkce = true,
    extraParams = {},
}) {
    if (!authorizationUrl) throw new OAuthError('OAUTH_NOT_CONFIGURED', 'Missing authorizationUrl.');
    if (!clientId) throw new OAuthError('OAUTH_NOT_CONFIGURED', 'Missing clientId.');
    if (!redirectUri) throw new OAuthError('OAUTH_NOT_CONFIGURED', 'Missing redirectUri.');

    const url = new URL(authorizationUrl);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);

    const scopeStr = Array.isArray(scopes) ? scopes.filter(Boolean).join(' ') : String(scopes || '').trim();
    if (scopeStr) url.searchParams.set('scope', scopeStr);

    if (usePkce && codeChallenge) {
        url.searchParams.set('code_challenge', codeChallenge);
        url.searchParams.set('code_challenge_method', 'S256');
    }

    for (const [k, v] of Object.entries(extraParams || {})) {
        if (v !== undefined && v !== null && v !== '') {
            url.searchParams.set(k, String(v));
        }
    }
    return url.toString();
}

/** Exchange an authorization code for access + refresh tokens. */
async function exchangeCodeForToken({
    tokenUrl,
    clientId,
    clientSecret = '',
    redirectUri,
    code,
    codeVerifier = '',
    tokenAuthMethod = 'body', // 'basic' | 'body'
    timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
    fetchImpl = fetch,
    providerId = null,
    accountId = null,
}) {
    if (!tokenUrl) throw new OAuthError('OAUTH_NOT_CONFIGURED', 'Missing tokenUrl.', { providerId, accountId });
    if (!code) throw new OAuthError('OAUTH_INVALID_GRANT', 'Missing authorization code.', { providerId, accountId });

    const body = new URLSearchParams();
    body.set('grant_type', 'authorization_code');
    body.set('code', code);
    body.set('redirect_uri', redirectUri);
    if (codeVerifier) body.set('code_verifier', codeVerifier);

    const headers = {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json',
    };

    if (tokenAuthMethod === 'basic' && clientSecret) {
        const creds = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
        headers.Authorization = `Basic ${creds}`;
    } else {
        body.set('client_id', clientId);
        if (clientSecret) body.set('client_secret', clientSecret);
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
        res = await fetchImpl(tokenUrl, { method: 'POST', headers, body: body.toString(), signal: ctrl.signal });
    } catch (err) {
        if (err.name === 'AbortError') {
            throw new OAuthError('OAUTH_NETWORK_TIMEOUT', `Token exchange timed out after ${timeoutMs}ms`, { providerId, accountId });
        }
        throw new OAuthError('OAUTH_PROVIDER_UNAVAILABLE', err.message, { providerId, accountId });
    } finally {
        clearTimeout(timer);
    }

    const rawText = await res.text();
    let json = {};
    try { json = rawText ? JSON.parse(rawText) : {}; } catch { json = { error_description: rawText.slice(0, 300) }; }

    if (!res.ok || json.error) {
        throw mapProviderError(json.error, json.error_description || json.message || rawText.slice(0, 200), res.status, {
            providerId,
            accountId,
        });
    }

    if (!json.access_token) {
        throw new OAuthError('OAUTH_INVALID_GRANT', 'Token endpoint returned no access_token.', { providerId, accountId });
    }

    return json;
}

module.exports = {
    generateCodeVerifier,
    generateCodeChallenge,
    verifyCodeChallenge,
    generateState,
    PendingAuthStore,
    buildAuthorizationUrl,
    exchangeCodeForToken,
    STATE_TTL_MS,
};
