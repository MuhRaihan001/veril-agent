'use strict';

const express = require('express');
const { mcpManager } = require('../src/mcp/manager');
const mcpStore = require('../src/mcp/config-store');
const { listProviders, addCustomProvider, removeCustomProvider, oauthManager } = require('../src/mcp/providers');
const { writeAudit } = require('../src/autonomous/policy');

const router = express.Router();

function buildIntegrationCatalog() {
    const overviewByName = new Map(mcpManager.getOverview().map(s => [s.name, s]));
    return listProviders().map(p => {
        const client = oauthManager.getPublicClientConfig(p.id);
        const connections = oauthManager.listConnections(p.id).map(c => {
            const serverName = c.mcpServerName || mcpStore.mcpServerNameForOAuth(p.id, c.accountId);
            const mcpState = overviewByName.get(serverName) || null;
            return {
                ...c,
                mcpServerName: serverName,
                mcpStatus: mcpState?.status || 'not_configured',
                toolCount: mcpState?.toolCount || 0,
                mcpError: mcpState?.error || null,
            };
        });
        const anyConnected = connections.some(c => c.status === 'connected');
        const anyReconnect = connections.some(c => c.status === 'reconnect_required' || c.mcpStatus === 'auth_required');
        return {
            id: p.id,
            name: p.name,
            category: p.category,
            description: p.description,
            mcpUrl: client.mcpUrl || p.mcpUrl,
            transport: p.transport,
            authType: p.authType,
            docsUrl: p.docsUrl,
            capabilities: p.capabilities || {},
            setupNotes: p.setupNotes || [],
            client,
            connections,
            status: anyConnected ? 'connected' : (anyReconnect ? 'reconnect_required' : 'disconnected'),
        };
    });
}

router.get('/', (req, res) => {
    res.json({ providers: buildIntegrationCatalog() });
});

router.post('/custom', (req, res) => {
    try {
        const created = addCustomProvider(req.body || {});
        if (req.body?.clientId || req.body?.clientSecret) {
            oauthManager.saveClientConfig(created.id, {
                clientId: req.body.clientId,
                clientSecret: req.body.clientSecret,
                redirectUri: req.body.redirectUri,
                scopes: req.body.defaultScopes || req.body.scopes,
                authorizationUrl: created.oauth.authorizationUrl,
                tokenUrl: created.oauth.tokenUrl,
                mcpUrl: created.mcpUrl,
            });
        }
        writeAudit({ event: 'custom_oauth_provider_added', provider: created.id, mcpUrl: created.mcpUrl });
        res.status(201).json({ ok: true, provider: created });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.delete('/custom/:id', (req, res) => {
    if (!removeCustomProvider(req.params.id)) {
        return res.status(404).json({ error: 'Custom provider not found' });
    }
    res.json({ ok: true });
});

module.exports = router;
