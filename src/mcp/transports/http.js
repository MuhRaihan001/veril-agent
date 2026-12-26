'use strict';

const { OAuthError } = require('../oauth/errors');

/**
 * Build an OAuth-aware fetch wrapper for remote HTTP/SSE MCP transports.
 * Injects fresh Bearer token on every request and retries once on HTTP 401 after refresh.
 */
function createOAuthFetch(authCfg, { oauthManager, fetchImpl = fetch } = {}) {
    const { providerId, accountId = 'default' } = authCfg;
    return async (url, init = {}) => {
        const { accessToken, tokenType } = await oauthManager.getValidAccessToken(providerId, accountId);
        const headers = new Headers(init.headers || {});
        headers.set('Authorization', `${tokenType || 'Bearer'} ${accessToken}`);

        let res = await fetchImpl(url, { ...init, headers });

        if (res.status === 401) {
            const refreshed = await oauthManager.forceRefresh(providerId, accountId);
            const retryHeaders = new Headers(init.headers || {});
            retryHeaders.set('Authorization', `${refreshed.tokenType || 'Bearer'} ${refreshed.accessToken}`);
            res = await fetchImpl(url, { ...init, headers: retryHeaders });
        }
        return res;
    };
}

async function buildRemoteTransportOpts(serverConfig, { oauthManager, fetchImpl = fetch } = {}) {
    const opts = {};
    if (serverConfig.headers && Object.keys(serverConfig.headers).length) {
        opts.requestInit = { headers: serverConfig.headers };
    }
    if (serverConfig.auth?.type === 'oauth') {
        await oauthManager.getValidAccessToken(
            serverConfig.auth.providerId,
            serverConfig.auth.accountId || 'default'
        );
        opts.fetch = createOAuthFetch(serverConfig.auth, { oauthManager, fetchImpl });
    }
    return Object.keys(opts).length ? opts : undefined;
}

async function createHttpTransport(serverConfig, sdk, ctx) {
    const url = new URL(serverConfig.url);
    const finalOpts = await buildRemoteTransportOpts(serverConfig, ctx);
    if (sdk.StreamableHTTPClientTransport) {
        return new sdk.StreamableHTTPClientTransport(url, finalOpts);
    }
    if (sdk.SSEClientTransport) {
        return new sdk.SSEClientTransport(url, finalOpts);
    }
    throw new OAuthError('UNSUPPORTED_TRANSPORT', 'No HTTP/SSE MCP transport available in installed SDK.');
}

module.exports = {
    createOAuthFetch,
    buildRemoteTransportOpts,
    createHttpTransport,
};
