'use strict';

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

module.exports = { loadSdk };
