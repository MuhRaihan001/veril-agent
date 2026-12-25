'use strict';

const express = require('express');
const { mcpManager, testServerConfig } = require('../src/mcp/manager');
const mcpStore = require('../src/mcp/config-store');
const { discoverOAuthMetadata } = require('../src/mcp/providers');
const { writeAudit } = require('../src/autonomous/policy');

const router = express.Router();

router.get('/', (req, res) => {
    res.json({ servers: mcpManager.getOverview(), presets: mcpStore.PRESETS });
});

router.post('/reload', async (req, res) => {
    try {
        const results = await mcpManager.connectAllFromConfig();
        res.json({ ok: true, results, servers: mcpManager.getOverview() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

async function saveMcpServer(req, res, { createOnly }) {
    const body = req.body || {};
    const originalName = createOnly ? null : req.params.name;
    try {
        const saved = mcpStore.upsertServer(body.name || originalName, body, { originalName, createOnly });
        if (saved.renamedFrom) await mcpManager.disconnectServer(saved.renamedFrom);
        const connection = body.connect === false
            ? { status: 'skipped' }
            : await mcpManager.syncServer(saved.name);
        writeAudit({ event: createOnly ? 'mcp_server_added' : 'mcp_server_updated', server: saved.name, via: 'web' });
        res.status(createOnly ? 201 : 200).json({
            ok: true,
            server: mcpManager.getOverview().find(s => s.name === saved.name),
            connection,
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
}

router.post('/servers', (req, res) => saveMcpServer(req, res, { createOnly: true }));
router.put('/servers/:name', (req, res) => saveMcpServer(req, res, { createOnly: false }));

router.delete('/servers/:name', async (req, res) => {
    const name = req.params.name;
    await mcpManager.disconnectServer(name);
    if (!mcpStore.removeServer(name)) return res.status(404).json({ error: 'MCP server not found' });
    writeAudit({ event: 'mcp_server_removed', server: name, via: 'web' });
    res.json({ ok: true });
});

router.post('/servers/:name/toggle', async (req, res) => {
    const name = req.params.name;
    const current = mcpStore.getServerRaw(name);
    if (!current) return res.status(404).json({ error: 'MCP server not found' });
    const enabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : current.enabled === false;
    mcpStore.setEnabled(name, enabled);
    const connection = await mcpManager.syncServer(name);
    writeAudit({ event: 'mcp_server_toggled', server: name, enabled, via: 'web' });
    res.json({ ok: true, enabled, connection, server: mcpManager.getOverview().find(s => s.name === name) });
});

router.post('/servers/:name/reconnect', async (req, res) => {
    const name = req.params.name;
    if (!mcpStore.getServerRaw(name)) return res.status(404).json({ error: 'MCP server not found' });
    const connection = await mcpManager.syncServer(name);
    res.json({ ok: connection.status === 'connected', connection, server: mcpManager.getOverview().find(s => s.name === name) });
});

router.post('/test', async (req, res) => {
    try {
        const body = req.body || {};
        const existing = body.originalName ? (mcpStore.getServerRaw(body.originalName) || {}) : {};
        const draft = mcpStore.normalizeServer(body, existing);
        res.json(await testServerConfig(draft));
    } catch (err) {
        res.status(400).json({ ok: false, error: err.message, tools: [] });
    }
});

router.post('/servers/:name/test', async (req, res) => {
    const cfg = mcpStore.getServerRaw(req.params.name);
    if (!cfg) return res.status(404).json({ error: 'MCP server not found' });
    res.json(await testServerConfig(cfg));
});

router.post('/import', async (req, res) => {
    try {
        const { json, overwrite = false } = req.body || {};
        const result = mcpStore.importServers(json ?? req.body, { overwrite });
        await Promise.all([...result.added, ...result.updated].map(n => mcpManager.syncServer(n)));
        writeAudit({ event: 'mcp_import', via: 'web', added: result.added, updated: result.updated });
        res.json({ ok: true, ...result, servers: mcpManager.getOverview() });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/export', (req, res) => {
    res.json(mcpStore.exportServers({ masked: true }));
});

router.post('/discover', async (req, res) => {
    try {
        const { url } = req.body || {};
        if (!url) return res.status(400).json({ error: 'url is required' });
        const meta = await discoverOAuthMetadata(url);
        res.json({ ok: true, ...meta });
    } catch (err) {
        res.status(400).json({ ok: false, error: err.message });
    }
});

module.exports = router;
