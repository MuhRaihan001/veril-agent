'use strict';

const assert = require('assert');
const http = require('http');

const { loadConfig } = require('../src/agents/utils/config');
const { ToolRegistry, defaultRegistry } = require('../src/agents/tools/registry');
const { registerBuiltinTools } = require('../src/agents/tools/builtins');
const { mcpManager } = require('../src/mcp/manager');
const { daemon } = require('../src/autonomous/daemon');
const memory = require('../src/autonomous/memory');
const { listApprovals } = require('../src/autonomous/policy');
const ClaudeModel = require('../src/agents/models/Anthropic');
const GeminiModel = require('../src/agents/models/Google');
const OpenAiModel = require('../src/agents/models/OpenAi');
const { app } = require('../server');

function httpGet(port, path) {
    return new Promise((resolve, reject) => {
        http.get({ hostname: '127.0.0.1', port, path }, (res) => {
            let body = '';
            res.on('data', c => { body += c; });
            res.on('end', () => {
                try { resolve({ status: res.statusCode, json: JSON.parse(body) }); }
                catch { resolve({ status: res.statusCode, body }); }
            });
        }).on('error', reject);
    });
}

async function run() {
    console.log('1. Checking config.json resolution...');
    const cfg = loadConfig();
    assert(cfg.autonomous && typeof cfg.autonomous === 'object', 'config.autonomous missing');
    assert(cfg['mcp-servers'] && typeof cfg['mcp-servers'] === 'object', 'config.mcp-servers missing');

    console.log('2. Checking ToolRegistry, builtins, and Policy guardrails...');
    const reg = new ToolRegistry();
    registerBuiltinTools(reg);
    assert(reg.list().length >= 9, `Expected >= 9 builtin tools, got ${reg.list().length}`);

    // Read tool auto-allowed in autonomous mode
    const dirRes = await reg.execute('list_directory', { dirPath: '.' }, { autonomous: true, source: 'test' });
    assert(dirRes.ok === true && Array.isArray(dirRes.output.entries), 'list_directory should auto-run');

    // Dangerous shell command blocked immediately
    const blockedRes = await reg.execute('run_shell', { command: 'rm -rf /' }, { autonomous: true, source: 'test' });
    assert(blockedRes.ok === false && blockedRes.blocked === true, 'Dangerous shell command should be blocked');

    // Write tool queued for approval in autonomous mode
    const writeRes = await reg.execute('write_file', { filePath: 'tmp_test.txt', content: 'hi' }, { autonomous: true, source: 'test' });
    assert(writeRes.ok === false && writeRes.pendingApproval === true && writeRes.approvalId, 'write_file should queue approval in autonomous mode');
    assert(listApprovals('pending').some(a => a.id === writeRes.approvalId), 'Queued approval should be persisted');

    console.log('3. Checking Persistent Memory...');
    const mem = memory.remember({ key: '__verify_key__', content: 'HAN autonomous verification ok', tags: ['verify'] });
    const found = memory.recall('autonomous verification', 5);
    assert(found.some(m => m.id === mem.id), 'Memory recall failed');
    assert(memory.forget(mem.id) === true, 'Memory forget failed');

    console.log('4. Checking MCP SDK dynamic import...');
    const sdk = await mcpManager._loadSdk();
    assert(typeof sdk.Client === 'function', 'MCP Client missing');
    assert(typeof sdk.StdioClientTransport === 'function', 'MCP StdioClientTransport missing');

    console.log('5. Checking Native Tool Request builders across all 3 LLM providers...');
    const sampleMsgs = [
        { role: 'system', content: 'You are HAN.' },
        { role: 'user', content: 'List current directory' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'tc_1', name: 'list_directory', args: { dirPath: '.' } }] },
        { role: 'tool', toolCallId: 'tc_1', toolName: 'list_directory', content: '{"ok":true}' },
    ];
    const sampleTools = reg.getToolSchemas().slice(0, 2);

    const claudeReq = new ClaudeModel('test-key')._buildToolRequest(sampleMsgs, 'claude-sonnet-4-5', sampleTools);
    assert(claudeReq.tools.length === 2 && claudeReq.messages.length >= 3, 'Claude tool request invalid');

    const geminiReq = new GeminiModel('test-key')._buildToolRequest(sampleMsgs, 'gemini-2.5-flash', sampleTools);
    assert(geminiReq.config.tools[0].functionDeclarations.length === 2, 'Gemini tool request invalid');

    // Verify Gemini thoughtSignature / rawParts preservation across multi-turn tool calls
    const geminiWithSig = new GeminiModel('test-key')._buildToolRequest([
        { role: 'user', content: 'Check repo' },
        {
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'tc_sig', name: 'list_directory', args: {}, thoughtSignature: 'sig_abc123' }],
            rawParts: [{ functionCall: { name: 'list_directory', args: {} }, thoughtSignature: 'sig_abc123' }],
        },
        { role: 'tool', toolCallId: 'tc_sig', toolName: 'list_directory', content: '{"ok":true}' },
    ], 'gemini-2.5-flash', sampleTools);
    const modelTurn = geminiWithSig.contents.find(c => c.role === 'model');
    assert.strictEqual(modelTurn?.parts?.[0]?.thoughtSignature, 'sig_abc123', 'Gemini thoughtSignature must be preserved');

    const openaiReq = new OpenAiModel('test-key')._buildToolRequest(sampleMsgs, 'gpt-4o-mini', sampleTools);
    assert(openaiReq.tools.length === 2 && openaiReq.messages.some(m => m.role === 'tool'), 'OpenAI tool request invalid');

    console.log('6. Checking Autonomous Daemon + Express API endpoints...');
    await daemon.start();
    const server = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = server.address().port;

    try {
        const st = await httpGet(port, '/api/autonomous/status');
        assert(st.status === 200 && st.json.started === true, '/api/autonomous/status failed');

        const toolsRes = await httpGet(port, '/api/tools');
        assert(toolsRes.status === 200 && toolsRes.json.count >= 9, '/api/tools failed');

        const mcpRes = await httpGet(port, '/api/mcp');
        assert(mcpRes.status === 200 && Array.isArray(mcpRes.json.servers), '/api/mcp failed');

        const aprRes = await httpGet(port, '/api/approvals');
        assert(aprRes.status === 200 && Array.isArray(aprRes.json.approvals), '/api/approvals failed');
    } finally {
        await daemon.stop();
        await new Promise(resolve => server.close(resolve));
    }

    console.log('\nALL AUTONOMOUS VERIFICATION CHECKS PASSED!');
}

run().catch(err => {
    console.error('VERIFICATION FAILED:', err);
    process.exit(1);
});
