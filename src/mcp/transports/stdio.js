'use strict';

const { OAuthError } = require('../oauth/errors');

function createStdioTransport(name, serverConfig, sdk, { entry, quiet = false } = {}) {
    if (serverConfig.auth?.type === 'oauth') {
        throw new OAuthError('UNSUPPORTED_TRANSPORT', 'OAuth 2.0 Bearer auth requires http or sse transport, not stdio.');
    }
    if (!serverConfig.command) {
        throw new Error(`MCP server "${name}" has no "command".`);
    }
    const transport = new sdk.StdioClientTransport({
        command: serverConfig.command,
        args: Array.isArray(serverConfig.args) ? serverConfig.args : [],
        env: { ...process.env, ...(serverConfig.env || {}) },
        ...(serverConfig.cwd ? { cwd: serverConfig.cwd } : {}),
        stderr: 'pipe',
    });

    const errStream = transport.stderr;
    if (errStream && entry) {
        errStream.on('data', (d) => {
            const text = d.toString();
            entry.stderrTail = (entry.stderrTail + text).slice(-1500);
            if (!quiet) process.stderr.write(`[mcp:${name}] ${text}`);
        });
    }
    return transport;
}

module.exports = { createStdioTransport };
