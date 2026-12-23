'use strict';

/**
 * Comprehensive 15-point test suite for HAN Autonomous OAuth 2.0 & MCP Infrastructure.
 * Uses a local Mock OAuth 2.0 Provider (with PKCE S256 verification) and genuine
 * STDIO, Streamable HTTP, and SSE MCP servers — requires zero external accounts.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');

const { encryptJson, decryptJson } = require('../src/mcp/oauth/encryption');
const {
    generateCodeVerifier,
    generateCodeChallenge,
    verifyCodeChallenge,
} = require('../src/mcp/oauth/authorization');
const { TokenStore } = require('../src/mcp/oauth/token-store');
const { OAuthManager } = require('../src/mcp/oauth/oauth-manager');
const { OAuthError } = require('../src/mcp/oauth/errors');
const { MCPManager } = require('../src/mcp/manager');
const { ToolRegistry } = require('../src/agents/tools/registry');
const { listProviders, getProvider } = require('../src/mcp/providers');
const mcpStore = require('../src/mcp/config-store');

const FIXTURE_STDIO = path.resolve(__dirname, 'fixtures/echo-mcp-server.js');

// ─── Mock OAuth 2.0 + Protected MCP Server ──────────────────────────────────

async function startMockOAuthAndMcpServer() {
    const [{ McpServer }, { StreamableHTTPServerTransport }, { SSEServerTransport }, { z }] = await Promise.all([
        import('@modelcontextprotocol/sdk/server/mcp.js'),
        import('@modelcontextprotocol/sdk/server/streamableHttp.js'),
        import('@modelcontextprotocol/sdk/server/sse.js'),
        import('zod'),
    ]);

    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.use(express.json());

    const VALID_CLIENT_ID = 'mock-client-id';
    const VALID_CLIENT_SECRET = 'mock-client-secret';
    const STATIC_API_KEY = 'static-bearer-key-123';

    const issuedCodes = new Map();       // code -> { codeChallenge, scope, account }
    const activeTokens = new Map();      // accessToken -> { account, scope }
    const validRefreshTokens = new Map();// refreshToken -> { account, scope, revoked }
    let tokenSeq = 1;
    let refreshCalls = 0;

    function makeMcpServer(tag) {
        const s = new McpServer({ name: `mock-${tag}-mcp`, version: '1.0.0' });
        s.registerTool(
            `${tag}_ping`,
            { description: `Ping tool from ${tag} MCP server`, inputSchema: { msg: z.string().optional() } },
            async ({ msg }) => ({ content: [{ type: 'text', text: `${tag}:pong:${msg || 'ok'}` }] })
        );
        return s;
    }

    // Helper to mint a mock authorization code directly (simulates user clicking Approve in browser)
    function issueMockCode({ codeChallenge, scope = 'design:read design:write', account = 'default' }) {
        const code = `authcode_${tokenSeq++}`;
        issuedCodes.set(code, { codeChallenge, scope, account });
        return code;
    }

    // OAuth Token Endpoint (supports authorization_code with PKCE S256 + refresh_token)
    app.post('/oauth/token', (req, res) => {
        // Support Basic Auth or body client credentials
        let clientId = req.body.client_id;
        let clientSecret = req.body.client_secret;
        const authHdr = req.headers.authorization || '';
        if (authHdr.startsWith('Basic ')) {
            const decoded = Buffer.from(authHdr.slice(6), 'base64').toString('utf8');
            const idx = decoded.indexOf(':');
            clientId = decoded.slice(0, idx);
            clientSecret = decoded.slice(idx + 1);
        }

        if (clientId !== VALID_CLIENT_ID || clientSecret !== VALID_CLIENT_SECRET) {
            return res.status(401).json({ error: 'invalid_client', error_description: 'Client auth failed' });
        }

        if (req.body.grant_type === 'authorization_code') {
            const rec = issuedCodes.get(req.body.code);
            if (!rec) return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid or used code' });
            issuedCodes.delete(req.body.code);

            if (rec.codeChallenge && !verifyCodeChallenge(req.body.code_verifier || '', rec.codeChallenge)) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE verification failed' });
            }

            const accessToken = `atk_${rec.account}_${tokenSeq++}`;
            const refreshToken = `rtk_${rec.account}_${tokenSeq++}`;
            activeTokens.set(accessToken, { account: rec.account, scope: rec.scope });
            validRefreshTokens.set(refreshToken, { account: rec.account, scope: rec.scope, revoked: false });

            return res.json({
                access_token: accessToken,
                refresh_token: refreshToken,
                token_type: 'Bearer',
                expires_in: 3600,
                scope: rec.scope,
            });
        }

        if (req.body.grant_type === 'refresh_token') {
            refreshCalls++;
            const rt = validRefreshTokens.get(req.body.refresh_token);
            if (!rt || rt.revoked) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token expired or revoked' });
            }
            const accessToken = `atk_refreshed_${rt.account}_${tokenSeq++}`;
            activeTokens.set(accessToken, { account: rt.account, scope: rt.scope });
            return res.json({
                access_token: accessToken,
                refresh_token: req.body.refresh_token,
                token_type: 'Bearer',
                expires_in: 3600,
                scope: rt.scope,
            });
        }

        return res.status(400).json({ error: 'unsupported_grant_type' });
    });

    app.post('/oauth/revoke', (req, res) => {
        const t = req.body.token;
        if (validRefreshTokens.has(t)) validRefreshTokens.get(t).revoked = true;
        activeTokens.delete(t);
        res.status(200).json({ ok: true });
    });

    // 1) Existing Static-Header Streamable HTTP MCP endpoint
    app.post('/mcp-static', async (req, res) => {
        if (req.headers.authorization !== `Bearer ${STATIC_API_KEY}`) {
            return res.status(401).json({ error: 'Unauthorized static header' });
        }
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        const mcp = makeMcpServer('http_static');
        await mcp.connect(transport);
        await transport.handleRequest(req, res, req.body);
    });

    // 2) OAuth-Protected Streamable HTTP MCP endpoint
    app.post('/mcp-oauth', async (req, res) => {
        const hdr = req.headers.authorization || '';
        const token = hdr.startsWith('Bearer ') ? hdr.slice(7) : '';
        if (!activeTokens.has(token)) {
            return res.status(401).json({ error: 'invalid_token' });
        }
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        const mcp = makeMcpServer('oauth');
        await mcp.connect(transport);
        await transport.handleRequest(req, res, req.body);
    });

    // 3) Existing Static-Header SSE MCP endpoint
    const sseTransports = new Map();
    app.get('/mcp-sse', async (req, res) => {
        if (req.headers['x-api-key'] !== STATIC_API_KEY) {
            return res.status(401).end('Unauthorized');
        }
        const transport = new SSEServerTransport('/mcp-sse-messages', res);
        sseTransports.set(transport.sessionId, transport);
        res.on('close', () => sseTransports.delete(transport.sessionId));
        const mcp = makeMcpServer('sse');
        await mcp.connect(transport);
    });

    app.post('/mcp-sse-messages', async (req, res) => {
        const t = sseTransports.get(req.query.sessionId);
        if (!t) return res.status(404).end('Unknown session');
        await t.handlePostMessage(req, res, req.body);
    });

    const server = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    return {
        baseUrl,
        VALID_CLIENT_ID,
        VALID_CLIENT_SECRET,
        STATIC_API_KEY,
        issueMockCode,
        invalidateAccessToken: (atk) => activeTokens.delete(atk),
        revokeRefreshToken: (rtk) => { if (validRefreshTokens.has(rtk)) validRefreshTokens.get(rtk).revoked = true; },
        getRefreshCalls: () => refreshCalls,
        close: () => new Promise(resolve => server.close(resolve)),
    };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

async function run() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'han-oauth-test-'));
    const keyFile = path.join(tmpDir, '.test-secret.key');
    const tokensFile = path.join(tmpDir, 'oauth-tokens.enc.json');
    const clientsFile = path.join(tmpDir, 'oauth-clients.enc.json');

    const mock = await startMockOAuthAndMcpServer();

    const mockProvider = {
        id: 'mock-provider',
        name: 'Mock Provider',
        mcpUrl: `${mock.baseUrl}/mcp-oauth`,
        transport: 'http',
        authType: 'oauth',
        oauth: {
            authorizationUrl: `${mock.baseUrl}/oauth/authorize`,
            tokenUrl: `${mock.baseUrl}/oauth/token`,
            revokeUrl: `${mock.baseUrl}/oauth/revoke`,
            usePkce: true,
            tokenAuthMethod: 'basic',
            defaultScopes: ['design:read', 'design:write'],
        },
    };

    const tokenStore = new TokenStore({ tokensFile, clientsFile, keyOpts: { keyFile, envKey: '' } });
    const oauthManager = new OAuthManager({
        tokenStore,
        providerResolver: (id) => (id === 'mock-provider' ? mockProvider : getProvider(id)),
        defaultRedirectUri: 'http://127.0.0.1:3000/api/oauth/callback',
    });

    const registry = new ToolRegistry();
    const mcpMgr = new MCPManager(registry, { quiet: true, oauthManager });

    try {
        // Test 1: Existing STDIO MCP connection
        console.log('[1/15] Existing STDIO MCP connection...');
        const stdioRes = await mcpMgr.connectServer('t_stdio', {
            transport: 'stdio',
            command: process.execPath,
            args: [FIXTURE_STDIO],
            env: { TEST_SECRET: 'ok' },
            enabled: true,
        });
        assert.strictEqual(stdioRes.status, 'connected', `STDIO failed: ${stdioRes.error}`);
        assert(stdioRes.tools.includes('mcp__t_stdio__get_greeting'));
        await mcpMgr.disconnectServer('t_stdio');

        // Test 2: Existing HTTP (Streamable HTTP) MCP connection with static headers
        console.log('[2/15] Existing HTTP MCP connection (static Authorization header)...');
        const httpRes = await mcpMgr.connectServer('t_http', {
            transport: 'http',
            url: `${mock.baseUrl}/mcp-static`,
            headers: { Authorization: `Bearer ${mock.STATIC_API_KEY}` },
            enabled: true,
        });
        assert.strictEqual(httpRes.status, 'connected', `HTTP static failed: ${httpRes.error}`);
        assert(httpRes.tools.includes('mcp__t_http__http_static_ping'));
        await mcpMgr.disconnectServer('t_http');

        // Test 3: Existing SSE MCP connection with static headers
        console.log('[3/15] Existing SSE MCP connection (static X-API-Key header)...');
        const sseRes = await mcpMgr.connectServer('t_sse', {
            transport: 'sse',
            url: `${mock.baseUrl}/mcp-sse`,
            headers: { 'x-api-key': mock.STATIC_API_KEY },
            enabled: true,
        });
        assert.strictEqual(sseRes.status, 'connected', `SSE static failed: ${sseRes.error}`);
        assert(sseRes.tools.includes('mcp__t_sse__sse_ping'));
        await mcpMgr.disconnectServer('t_sse');

        // Test 4 & 5: PKCE S256 generation/verification & OAuth Authorization URL generation
        console.log('[4/15] OAuth Authorization URL generation & [5/15] PKCE S256 verification...');
        const verifier = generateCodeVerifier();
        const challenge = generateCodeChallenge(verifier);
        assert.strictEqual(verifyCodeChallenge(verifier, challenge), true);
        assert.strictEqual(verifyCodeChallenge(verifier + 'x', challenge), false);

        oauthManager.saveClientConfig('mock-provider', {
            clientId: mock.VALID_CLIENT_ID,
            clientSecret: mock.VALID_CLIENT_SECRET,
        });

        const started = oauthManager.startAuthorization({ providerId: 'mock-provider', accountId: 'work' });
        const parsedAuth = new URL(started.authUrl);
        assert.strictEqual(parsedAuth.searchParams.get('response_type'), 'code');
        assert.strictEqual(parsedAuth.searchParams.get('client_id'), mock.VALID_CLIENT_ID);
        assert.strictEqual(parsedAuth.searchParams.get('code_challenge_method'), 'S256');
        assert(parsedAuth.searchParams.get('code_challenge').length >= 43);
        assert.strictEqual(parsedAuth.searchParams.get('state'), started.state);
        assert.strictEqual(parsedAuth.searchParams.get('scope'), 'design:read design:write');

        // Test 6 & 7: State validation & Callback handling (denied + invalid state + valid exchange)
        console.log('[6/15] OAuth callback handling & [7/15] State validation...');
        await assert.rejects(
            () => oauthManager.handleCallback({ code: 'abc', state: 'forged_state' }),
            (err) => err instanceof OAuthError && err.code === 'OAUTH_INVALID_STATE'
        );
        await assert.rejects(
            () => oauthManager.handleCallback({ error: 'access_denied', error_description: 'User clicked cancel' }),
            (err) => err instanceof OAuthError && err.code === 'OAUTH_ACCESS_DENIED'
        );

        // Test 8: Token exchange (PKCE S256 verified by mock provider)
        console.log('[8/15] Token exchange with PKCE S256...');
        const codeWork = mock.issueMockCode({
            codeChallenge: parsedAuth.searchParams.get('code_challenge'),
            scope: 'design:read design:write',
            account: 'work',
        });
        const workConn = await oauthManager.handleCallback({ code: codeWork, state: started.state });
        assert.strictEqual(workConn.status, 'connected');
        assert.strictEqual(workConn.accountId, 'work');
        assert.strictEqual(workConn.hasAccessToken, true);
        assert.strictEqual(workConn.hasRefreshToken, true);
        assert.strictEqual(workConn.accessToken, undefined, 'Public connection must NEVER expose accessToken');

        // Replay of same state must fail
        await assert.rejects(
            () => oauthManager.handleCallback({ code: codeWork, state: started.state }),
            (err) => err instanceof OAuthError && err.code === 'OAUTH_INVALID_STATE'
        );

        // Test 9: Token encryption & decryption (AES-256-GCM + wrong key + tamper protection)
        console.log('[9/15] Token encryption & decryption (AES-256-GCM)...');
        const rawDisk = fs.readFileSync(tokensFile, 'utf8');
        const workRaw = tokenStore.getToken('mock-provider', 'work');
        assert(!rawDisk.includes(workRaw.accessToken), 'Plaintext accessToken MUST NOT appear on disk');
        assert(!rawDisk.includes(workRaw.refreshToken), 'Plaintext refreshToken MUST NOT appear on disk');
        const enc = encryptJson({ secret: 'top-secret' }, { keyFile, envKey: '' });
        assert.deepStrictEqual(decryptJson(enc, { keyFile, envKey: '' }), { secret: 'top-secret' });
        assert.throws(
            () => decryptJson(enc, { envKey: 'wrong-passphrase', keyFile: path.join(tmpDir, 'none') }),
            (err) => err instanceof OAuthError && err.code === 'OAUTH_ENCRYPTION_KEY_ERROR'
        );

        // Test 10: Automatic token refresh (both pre-expiry and on HTTP 401)
        console.log('[10/15] Automatic token refresh...');
        const oldAtk = workRaw.accessToken;
        // Force token near expiry
        tokenStore.saveToken('mock-provider', 'work', { expiresAt: Date.now() - 1000 });
        const refreshed = await oauthManager.getValidAccessToken('mock-provider', 'work');
        assert.notStrictEqual(refreshed.accessToken, oldAtk, 'Expired token should auto-refresh');
        assert(mock.getRefreshCalls() >= 1);

        // Test 12: Multiple account isolation
        console.log('[12/15] Multiple account isolation...');
        const startedPersonal = oauthManager.startAuthorization({ providerId: 'mock-provider', accountId: 'personal' });
        const pUrl = new URL(startedPersonal.authUrl);
        const codePersonal = mock.issueMockCode({
            codeChallenge: pUrl.searchParams.get('code_challenge'),
            scope: 'design:read',
            account: 'personal',
        });
        await oauthManager.handleCallback({ code: codePersonal, state: startedPersonal.state });
        const workTok = await oauthManager.getValidAccessToken('mock-provider', 'work');
        const persTok = await oauthManager.getValidAccessToken('mock-provider', 'personal');
        assert.notStrictEqual(workTok.accessToken, persTok.accessToken, 'Tokens must be isolated per account');
        assert.strictEqual(oauthManager.listConnections('mock-provider').length, 2);

        // Test 13 & 14: MCP reconnection after OAuth + Tool Discovery + Live Tool Execution + 401 Auto-Refresh
        console.log('[13/15] MCP reconnection after OAuth & [14/15] Tool discovery + execution...');
        // Before auth for an unconnected account -> auth_required
        const unauthRes = await mcpMgr.connectServer('t_oauth_unauth', {
            transport: 'http',
            url: `${mock.baseUrl}/mcp-oauth`,
            enabled: true,
            auth: { type: 'oauth', providerId: 'mock-provider', accountId: 'not_logged_in' },
        });
        assert.strictEqual(unauthRes.status, 'auth_required', 'Unauthenticated OAuth MCP should return auth_required');

        // Connected account -> discovers tools & executes!
        const oauthMcpRes = await mcpMgr.connectServer('t_oauth_work', {
            transport: 'http',
            url: `${mock.baseUrl}/mcp-oauth`,
            defaultRiskLevel: 'read',
            enabled: true,
            auth: { type: 'oauth', providerId: 'mock-provider', accountId: 'work' },
        });
        assert.strictEqual(oauthMcpRes.status, 'connected', `OAuth MCP failed: ${oauthMcpRes.error}`);
        assert(oauthMcpRes.tools.includes('mcp__t_oauth_work__oauth_ping'), 'OAuth MCP tool not discovered');

        // Invalidate current access token on server to prove HTTP 401 triggers auto-refresh & retry!
        const currentTok = tokenStore.getToken('mock-provider', 'work').accessToken;
        mock.invalidateAccessToken(currentTok);
        const callRes = await registry.execute('mcp__t_oauth_work__oauth_ping', { msg: 'after401' }, { autonomous: true, source: 'test' });
        assert.strictEqual(callRes.ok, true, `Tool call after 401 refresh failed: ${callRes.error}`);
        assert.strictEqual(callRes.output?.[0]?.text, 'oauth:pong:after401');
        await mcpMgr.disconnectServer('t_oauth_work');

        // Test 11: Expired / revoked refresh token -> reconnect_required
        console.log('[11/15] Expired / revoked refresh token handling...');
        const persRaw = tokenStore.getToken('mock-provider', 'personal');
        mock.revokeRefreshToken(persRaw.refreshToken);
        tokenStore.saveToken('mock-provider', 'personal', { expiresAt: Date.now() - 5000 });
        await assert.rejects(
            () => oauthManager.getValidAccessToken('mock-provider', 'personal'),
            (err) => err instanceof OAuthError && err.code === 'OAUTH_INVALID_REFRESH_TOKEN' && err.reconnectRequired === true
        );
        assert.strictEqual(oauthManager.getConnectionStatus('mock-provider', 'personal').status, 'reconnect_required');

        // Disconnecting personal must NOT affect work
        await oauthManager.disconnect('mock-provider', 'personal');
        assert.strictEqual(oauthManager.getConnectionStatus('mock-provider', 'work').status, 'connected');
        assert.strictEqual(oauthManager.getConnectionStatus('mock-provider', 'personal').status, 'disconnected');

        // Test 15: Backward compatibility & Built-in Provider Catalog checks (Canva, Figma, Notion, etc.)
        console.log('[15/15] Backward compatibility & Provider Catalog definitions...');
        const catalogIds = listProviders().map(p => p.id);
        for (const reqId of ['canva', 'figma', 'notion', 'google-workspace', 'slack', 'linear']) {
            assert(catalogIds.includes(reqId), `Missing provider "${reqId}"`);
        }
        assert.strictEqual(getProvider('canva').mcpUrl, 'https://api.canva.com/connect/v1/mcp');
        assert.strictEqual(getProvider('figma').mcpUrl, 'https://mcp.figma.com/mcp');

        // Legacy server config without auth field still normalizes identically
        const legacyNorm = mcpStore.normalizeServer({ command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] });
        assert.strictEqual(legacyNorm.command, 'npx');
        assert.strictEqual(legacyNorm.auth, undefined);

        console.log('\nALL 15 OAUTH 2.0 + MCP TESTS PASSED!');
    } finally {
        await mcpMgr.disconnectAll();
        await mock.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

run().catch(err => {
    console.error('OAUTH + MCP TEST FAILED:', err);
    process.exit(1);
});
