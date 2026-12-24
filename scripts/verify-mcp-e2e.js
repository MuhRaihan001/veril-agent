'use strict';

/**
 * End-to-end verification of MCP configuration across BOTH:
 *  1) CLI (`src/mcp-cli.js` + `src/mcp/config-store.js`)
 *  2) Web REST API (`server.js` + `src/mcp/manager.js` + `ToolRegistry`)
 * using a real local stdio MCP server (`scripts/fixtures/echo-mcp-server.js`).
 */
const assert = require('assert');
const path = require('path');
const http = require('http');

const mcpCli = require('../src/cli/mcp-cli');
const mcpStore = require('../src/mcp/config-store');
const { defaultRegistry } = require('../src/agents/tools/registry');
const { daemon } = require('../src/autonomous/daemon');
const { app } = require('../server');

const FIXTURE = path.resolve(__dirname, 'fixtures/echo-mcp-server.js');
const TEST_NAME = 'e2e_echo_test';

function req(port, method, urlPath, body) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? null : JSON.stringify(body);
        const r = http.request({
            hostname: '127.0.0.1',
            port,
            path: urlPath,
            method,
            headers: payload
                ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
                : {},
        }, (res) => {
            let raw = '';
            res.on('data', c => { raw += c; });
            res.on('end', () => {
                try { resolve({ status: res.statusCode, json: JSON.parse(raw) }); }
                catch { resolve({ status: res.statusCode, body: raw }); }
            });
        });
        r.on('error', reject);
        if (payload) r.write(payload);
        r.end();
    });
}

async function run() {
    // Ensure clean slate
    mcpStore.removeServer(TEST_NAME);

    console.log('1. Testing CLI: add + auto-test against real local MCP server...');
    const addCode = await mcpCli.run([
        'add', TEST_NAME,
        '--command', process.execPath,
        '--args', `"${FIXTURE}"`,
        '--env', 'TEST_SECRET=supersecret_12345',
    ]);
    assert.strictEqual(addCode, 0, 'CLI add + test should exit 0');

    const pub = mcpStore.listServers().find(s => s.name === TEST_NAME);
    assert(pub, 'Server should be saved in config.json');
    assert(pub.env.TEST_SECRET.includes('••••'), 'Secret should be masked in public view');
    assert.strictEqual(mcpStore.getServerRaw(TEST_NAME).env.TEST_SECRET, 'supersecret_12345', 'Raw secret should be preserved');

    console.log('2. Testing CLI: disable / enable / test / remove...');
    assert.strictEqual(await mcpCli.run(['disable', TEST_NAME]), 0);
    assert.strictEqual(mcpStore.getServerRaw(TEST_NAME).enabled, false);
    assert.strictEqual(await mcpCli.run(['enable', TEST_NAME]), 0);
    assert.strictEqual(mcpStore.getServerRaw(TEST_NAME).enabled, true);
    assert.strictEqual(await mcpCli.run(['test', TEST_NAME]), 0);
    assert.strictEqual(await mcpCli.run(['remove', TEST_NAME]), 0);
    assert.strictEqual(mcpStore.getServerRaw(TEST_NAME), null, 'Server should be removed');

    console.log('3. Testing Web API: /api/mcp/test, CRUD, live tool call, secret preservation, toggle, delete...');
    await daemon.start();
    const server = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = server.address().port;

    try {
        // Test unsaved draft
        const testRes = await req(port, 'POST', '/api/mcp/test', {
            transport: 'stdio',
            command: process.execPath,
            args: [FIXTURE],
            env: 'TEST_SECRET=draft_secret_999',
        });
        assert.strictEqual(testRes.status, 200, 'POST /api/mcp/test should return 200');
        assert.strictEqual(testRes.json.ok, true, `Draft test failed: ${testRes.json.error}`);
        assert(testRes.json.tools.some(t => t.name === 'get_greeting'), 'Should discover get_greeting');
        assert(testRes.json.tools.some(t => t.name === 'write_note'), 'Should discover write_note');

        // Create & live-connect
        const createRes = await req(port, 'POST', '/api/mcp/servers', {
            name: TEST_NAME,
            transport: 'stdio',
            command: process.execPath,
            args: [FIXTURE],
            env: 'TEST_SECRET=web_secret_987654',
            enabled: true,
        });
        assert.strictEqual(createRes.status, 201, `POST /api/mcp/servers failed: ${JSON.stringify(createRes.json)}`);
        assert.strictEqual(createRes.json.connection.status, 'connected', 'Server should connect live');
        assert.strictEqual(createRes.json.server.toolCount, 2, 'Should expose 2 tools');

        // Verify live tool execution through ToolRegistry
        const toolName = `mcp__${TEST_NAME}__get_greeting`;
        const toolsRes = await req(port, 'GET', '/api/tools');
        assert(toolsRes.json.tools.some(t => t.name === toolName), 'MCP tool should appear in /api/tools');

        const execRes = await defaultRegistry.execute(toolName, { name: 'Raihan' }, { autonomous: true, source: 'e2e' });
        assert.strictEqual(execRes.ok, true, `Live MCP tool execution failed: ${execRes.error}`);
        const textOut = execRes.output?.[0]?.text || '';
        assert(textOut.includes('Hello, Raihan!') && textOut.includes('env=set'), `Unexpected tool output: ${textOut}`);

        // Update sending back masked secret -> must keep real secret
        const maskedVal = createRes.json.server.env.TEST_SECRET;
        assert(maskedVal.includes('••••'), 'Web response must mask secret');
        const updRes = await req(port, 'PUT', `/api/mcp/servers/${TEST_NAME}`, {
            name: TEST_NAME,
            transport: 'stdio',
            command: process.execPath,
            args: [FIXTURE],
            env: `TEST_SECRET=${maskedVal}`,
            enabled: true,
        });
        assert.strictEqual(updRes.status, 200);
        assert.strictEqual(mcpStore.getServerRaw(TEST_NAME).env.TEST_SECRET, 'web_secret_987654', 'Masked secret must preserve stored value');

        // Toggle off -> disconnects & unregisters tools
        const togOff = await req(port, 'POST', `/api/mcp/servers/${TEST_NAME}/toggle`, {});
        assert.strictEqual(togOff.status, 200);
        assert.strictEqual(togOff.json.enabled, false);
        assert.strictEqual(defaultRegistry.get(toolName), null, 'Disabled MCP server tools must be unregistered');

        // Delete
        const delRes = await req(port, 'DELETE', `/api/mcp/servers/${TEST_NAME}`);
        assert.strictEqual(delRes.status, 200);
        assert.strictEqual(mcpStore.getServerRaw(TEST_NAME), null);
    } finally {
        mcpStore.removeServer(TEST_NAME);
        await daemon.stop();
        await new Promise(resolve => server.close(resolve));
    }

    console.log('\nALL MCP WEB + CLI END-TO-END CHECKS PASSED!');
}

run().catch(err => {
    mcpStore.removeServer(TEST_NAME);
    console.error('E2E VERIFICATION FAILED:', err);
    process.exit(1);
});
