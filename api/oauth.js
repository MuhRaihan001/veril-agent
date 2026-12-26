'use strict';

const express = require('express');
const { mcpManager } = require('../src/mcp/manager');
const mcpStore = require('../src/mcp/config-store');
const { getProvider, oauthManager } = require('../src/mcp/providers');
const { renderCallbackHtml } = require('../src/mcp/oauth/callback-server');
const { OAuthError } = require('../src/mcp/oauth/errors');
const { writeAudit } = require('../src/autonomous/policy');

const router = express.Router();

router.post('/clients/:providerId', (req, res) => {
    try {
        const saved = oauthManager.saveClientConfig(req.params.providerId, req.body || {});
        writeAudit({ event: 'oauth_client_configured', provider: saved.providerId, via: 'web' });
        res.json({ ok: true, client: oauthManager.getPublicClientConfig(saved.providerId) });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

router.post('/start', (req, res) => {
    try {
        const { providerId, accountId = 'default', label = '', redirectUri } = req.body || {};
        if (!providerId) return res.status(400).json({ error: 'providerId is required' });
        const serverName = mcpStore.mcpServerNameForOAuth(providerId, accountId);
        const defaultRedirect = redirectUri || `${req.protocol}://${req.get('host')}/api/oauth/callback`;
        const started = oauthManager.startAuthorization({
            providerId,
            accountId,
            label: label || accountId,
            mcpServerName: serverName,
            overrides: { redirectUri: defaultRedirect },
        });
        writeAudit({ event: 'oauth_started', provider: started.providerId, accountId: started.accountId, via: 'web' });
        res.json({ ok: true, ...started });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

router.get('/callback', async (req, res) => {
    try {
        const conn = await oauthManager.handleCallback(req.query || {});
        const provider = getProvider(conn.providerId);
        const clientCfg = oauthManager.getPublicClientConfig(conn.providerId);
        const mcpUrl = clientCfg.mcpUrl || provider?.mcpUrl;
        const serverName = conn.mcpServerName || mcpStore.mcpServerNameForOAuth(conn.providerId, conn.accountId);

        let mcpConnection = null;
        if (mcpUrl) {
            mcpStore.upsertServer(serverName, {
                transport: provider?.transport || 'http',
                url: mcpUrl,
                enabled: true,
                auth: { type: 'oauth', providerId: conn.providerId, accountId: conn.accountId },
            });
            mcpConnection = await mcpManager.syncServer(serverName);
        }

        writeAudit({
            event: 'oauth_connected',
            provider: conn.providerId,
            accountId: conn.accountId,
            mcpStatus: mcpConnection?.status || 'no_endpoint',
            toolCount: mcpConnection?.tools?.length || 0,
        });

        const msg = mcpConnection?.status === 'connected'
            ? `Terhubung ke ${provider?.name || conn.providerId} (${conn.accountId}) — ${mcpConnection.tools.length} MCP tools ditemukan.`
            : (mcpConnection?.status === 'error'
                ? `OAuth berhasil untuk ${conn.providerId} (${conn.accountId}), namun koneksi MCP gagal: ${mcpConnection.error}`
                : `OAuth berhasil untuk ${conn.providerId} (${conn.accountId}).`);

        res.status(200).type('html').send(renderCallbackHtml({
            ok: true,
            title: '✔ OAuth Terhubung',
            message: msg,
            payload: {
                providerId: conn.providerId,
                accountId: conn.accountId,
                mcpStatus: mcpConnection?.status || null,
                toolCount: mcpConnection?.tools?.length || 0,
            },
        }));
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        const baseMsg = err instanceof OAuthError ? err.userMessage : err.message;
        const detail = err instanceof OAuthError && err.detail ? err.detail : '';
        const msg = detail ? `${baseMsg}\n\nProvider detail: ${detail}` : baseMsg;
        writeAudit({ event: 'oauth_callback_error', code: err.code || 'ERROR', error: baseMsg, detail: detail || undefined });
        res.status(status).type('html').send(renderCallbackHtml({
            ok: false,
            title: '✖ OAuth Gagal',
            message: msg,
            payload: { error: msg, detail, code: err.code || 'OAUTH_ERROR' },
        }));
    }
});

router.get('/connections', (req, res) => {
    res.json({ connections: oauthManager.listConnections(req.query.providerId || null) });
});

router.post('/disconnect', async (req, res) => {
    try {
        const { providerId, accountId = 'default', revoke = true } = req.body || {};
        if (!providerId) return res.status(400).json({ error: 'providerId is required' });
        const result = await oauthManager.disconnect(providerId, accountId, { revoke });
        const serverName = mcpStore.mcpServerNameForOAuth(providerId, accountId);
        await mcpManager.disconnectServer(serverName);
        if (mcpStore.getServerRaw(serverName)) mcpStore.setEnabled(serverName, false);
        writeAudit({ event: 'oauth_disconnected', provider: providerId, accountId, revokedRemotely: result.revokedRemotely });
        res.json({ ok: true, ...result });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

router.post('/reconnect', async (req, res) => {
    try {
        const { providerId, accountId = 'default' } = req.body || {};
        if (!providerId) return res.status(400).json({ error: 'providerId is required' });
        const serverName = mcpStore.mcpServerNameForOAuth(providerId, accountId);

        try {
            await oauthManager.forceRefresh(providerId, accountId);
            const mcpConnection = mcpStore.getServerRaw(serverName)
                ? await mcpManager.syncServer(serverName)
                : null;
            return res.json({ ok: true, refreshed: true, mcpConnection });
        } catch {
            const defaultRedirect = `${req.protocol}://${req.get('host')}/api/oauth/callback`;
            const started = oauthManager.startAuthorization({
                providerId,
                accountId,
                mcpServerName: serverName,
                overrides: { redirectUri: defaultRedirect },
            });
            return res.json({ ok: true, refreshed: false, requiresAuth: true, ...started });
        }
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

module.exports = router;
