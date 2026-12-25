'use strict';

const express = require('express');
const { loadConfig, saveConfig, VALID_PROVIDERS } = require('../src/agents/utils/config');
const { getProvidersSummary, clearCooldown } = require('../src/agents/utils/failover');

const router = express.Router();

router.get('/providers', (req, res) => {
    res.json(getProvidersSummary());
});

router.post('/', (req, res) => {
    const { provider, apiKey, model, setAsCurrent, providers, autoFailover, resetCooldowns } = req.body || {};
    try {
        if (provider && !VALID_PROVIDERS.includes(provider)) {
            return res.status(400).json({ error: `Provider "${provider}" tidak dikenal.` });
        }
        const cur = loadConfig();
        const updates = {};
        const nextModels = { ...(cur.providerModels || {}) };

        if (provider && apiKey) updates[`${provider}-api-key`] = apiKey.trim();
        if (provider && model) nextModels[provider] = model.trim();
        if (setAsCurrent && provider) updates['current-provider'] = provider;
        if (setAsCurrent && model) updates['current-models'] = model.trim();

        if (providers && typeof providers === 'object') {
            for (const p of VALID_PROVIDERS) {
                const entry = providers[p];
                if (!entry || typeof entry !== 'object') continue;
                if (typeof entry.apiKey === 'string' && entry.apiKey.trim()) {
                    updates[`${p}-api-key`] = entry.apiKey.trim();
                }
                if (typeof entry.model === 'string' && entry.model.trim()) {
                    nextModels[p] = entry.model.trim();
                    if (p === (updates['current-provider'] || cur['current-provider'])) {
                        updates['current-models'] = entry.model.trim();
                    }
                }
            }
        }

        if (Object.keys(nextModels).length) updates.providerModels = nextModels;
        if (typeof autoFailover === 'boolean') updates.autoFailover = autoFailover;
        if (resetCooldowns) clearCooldown();

        const cfg = saveConfig(updates);
        res.json({
            provider: cfg['current-provider'] || null,
            model: cfg['current-models'] || null,
            summary: getProvidersSummary(cfg),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
