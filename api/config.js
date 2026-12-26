'use strict';

const express = require('express');
const {
    loadConfig,
    saveConfig,
    VALID_PROVIDERS,
    normalizeApiKeys,
    parseApiKeysInput,
    getProviderApiKeys,
} = require('../src/agents/utils/config');
const { getProvidersSummary, clearCooldown, getModelForProvider } = require('../src/agents/utils/failover');

const router = express.Router();

router.get('/providers', (req, res) => {
    res.json(getProvidersSummary());
});

/**
 * Instant model switch endpoint (used by the floating Model Switcher in Web UI).
 * Body: { provider, model }
 */
router.post('/switch-model', (req, res) => {
    const { provider, model } = req.body || {};
    try {
        const p = String(provider || '').toLowerCase().trim();
        const m = String(model || '').trim();
        if (!VALID_PROVIDERS.includes(p)) {
            return res.status(400).json({ error: `Provider "${provider}" tidak dikenal.` });
        }
        const cur = loadConfig();
        const chosenModel = m || getModelForProvider(p, cur);
        if (!chosenModel) {
            return res.status(400).json({ error: 'Model name is required.' });
        }
        const nextModels = { ...(cur.providerModels || {}), [p]: chosenModel };
        const cfg = saveConfig({
            'current-provider': p,
            'current-models': chosenModel,
            providerModels: nextModels,
        });
        res.json({
            ok: true,
            provider: cfg['current-provider'],
            model: cfg['current-models'],
            summary: getProvidersSummary(cfg),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * Manage API key arrays per provider:
 *   action: 'add'     -> appends one or more keys (apiKey or apiKeys)
 *   action: 'remove'  -> removes key at `index`
 *   action: 'reorder' -> moves key from `index` to `toIndex`
 *   action: 'replace' -> replaces full key array with `apiKeys`
 *   action: 'clear'   -> empties the provider's key array
 */
router.post('/keys', (req, res) => {
    const { provider, action, apiKey, apiKeys, index, toIndex } = req.body || {};
    try {
        const p = String(provider || '').toLowerCase().trim();
        if (!VALID_PROVIDERS.includes(p)) {
            return res.status(400).json({ error: `Provider "${provider}" tidak dikenal.` });
        }
        const cur = loadConfig();
        let list = getProviderApiKeys(p, cur);

        if (action === 'add') {
            const incoming = apiKeys !== undefined
                ? parseApiKeysInput(apiKeys)
                : parseApiKeysInput(apiKey);
            if (!incoming.length) {
                return res.status(400).json({ error: 'API key tidak boleh kosong.' });
            }
            list = normalizeApiKeys([...list, ...incoming]);
        } else if (action === 'remove') {
            const idx = Number(index);
            if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) {
                return res.status(400).json({ error: `Invalid key index: ${index}` });
            }
            list.splice(idx, 1);
            clearCooldown(p);
        } else if (action === 'reorder') {
            const from = Number(index);
            const to = Number(toIndex);
            if (!Number.isInteger(from) || from < 0 || from >= list.length || !Number.isInteger(to) || to < 0 || to >= list.length) {
                return res.status(400).json({ error: 'Invalid reorder indices.' });
            }
            const [moved] = list.splice(from, 1);
            list.splice(to, 0, moved);
            clearCooldown(p);
        } else if (action === 'replace') {
            list = parseApiKeysInput(apiKeys ?? apiKey ?? []);
            clearCooldown(p);
        } else if (action === 'clear') {
            list = [];
            clearCooldown(p);
        } else {
            return res.status(400).json({ error: `Unknown keys action "${action}".` });
        }

        const cfg = saveConfig({ [`${p}-api-key`]: list });
        res.json({
            ok: true,
            provider: p,
            keyCount: list.length,
            summary: getProvidersSummary(cfg),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/', (req, res) => {
    const {
        provider,
        apiKey,
        apiKeys,
        replaceKeys,
        model,
        baseUrl,
        baseURL,
        setAsCurrent,
        providers,
        autoFailover,
        resetCooldowns,
        budget,
    } = req.body || {};

    try {
        if (provider && !VALID_PROVIDERS.includes(provider)) {
            return res.status(400).json({ error: `Provider "${provider}" tidak dikenal.` });
        }
        const cur = loadConfig();
        const updates = {};
        const nextModels = { ...(cur.providerModels || {}) };

        if (provider) {
            const existingKeys = getProviderApiKeys(provider, cur);
            if (Array.isArray(apiKeys)) {
                updates[`${provider}-api-key`] = normalizeApiKeys(apiKeys);
            } else if (typeof apiKey === 'string' && apiKey.trim()) {
                const incoming = parseApiKeysInput(apiKey);
                updates[`${provider}-api-key`] = replaceKeys
                    ? incoming
                    : normalizeApiKeys([...existingKeys, ...incoming]);
            }
            if (provider === 'openai' && typeof (baseURL ?? baseUrl) === 'string') {
                updates['openai-base-url'] = String(baseURL ?? baseUrl).trim();
            }
            if (model) nextModels[provider] = String(model).trim();
            if (setAsCurrent) updates['current-provider'] = provider;
            if (setAsCurrent && model) updates['current-models'] = String(model).trim();
        }

        if (providers && typeof providers === 'object') {
            for (const p of VALID_PROVIDERS) {
                const entry = providers[p];
                if (!entry || typeof entry !== 'object') continue;
                const existingKeys = getProviderApiKeys(p, cur);
                if (Array.isArray(entry.apiKeys)) {
                    updates[`${p}-api-key`] = normalizeApiKeys(entry.apiKeys);
                } else if (typeof entry.addApiKey === 'string' && entry.addApiKey.trim()) {
                    updates[`${p}-api-key`] = normalizeApiKeys([...existingKeys, ...parseApiKeysInput(entry.addApiKey)]);
                } else if (typeof entry.apiKey === 'string' && entry.apiKey.trim()) {
                    const incoming = parseApiKeysInput(entry.apiKey);
                    updates[`${p}-api-key`] = entry.replaceKeys
                        ? incoming
                        : normalizeApiKeys([...existingKeys, ...incoming]);
                }
                if (p === 'openai' && typeof (entry.baseURL ?? entry.baseUrl) === 'string') {
                    updates['openai-base-url'] = String(entry.baseURL ?? entry.baseUrl).trim();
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
        if (budget && typeof budget === 'object') {
            updates.autonomous = {
                ...(cur.autonomous || {}),
                budget: {
                    ...(cur.autonomous?.budget || {}),
                    ...(budget.dailyMaxTokens !== undefined ? { dailyMaxTokens: Math.max(0, Number(budget.dailyMaxTokens) || 0) } : {}),
                    ...(budget.dailyMaxCostUsd !== undefined ? { dailyMaxCostUsd: Math.max(0, Number(budget.dailyMaxCostUsd) || 0) } : {}),
                    ...(typeof budget.enforceInAutonomous === 'boolean' ? { enforceInAutonomous: budget.enforceInAutonomous } : {}),
                    ...(typeof budget.enforceInInteractive === 'boolean' ? { enforceInInteractive: budget.enforceInInteractive } : {}),
                },
            };
        }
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
