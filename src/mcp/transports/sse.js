'use strict';

const { OAuthError } = require('../oauth/errors');
const { buildRemoteTransportOpts } = require('./http');

async function createSseTransport(serverConfig, sdk, ctx) {
    const url = new URL(serverConfig.url);
    const finalOpts = await buildRemoteTransportOpts(serverConfig, ctx);
    if (sdk.SSEClientTransport) {
        return new sdk.SSEClientTransport(url, finalOpts);
    }
    if (sdk.StreamableHTTPClientTransport) {
        return new sdk.StreamableHTTPClientTransport(url, finalOpts);
    }
    throw new OAuthError('UNSUPPORTED_TRANSPORT', 'No SSE/HTTP MCP transport available in installed SDK.');
}

module.exports = { createSseTransport };
