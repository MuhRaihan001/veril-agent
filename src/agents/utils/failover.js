'use strict';

/**
 * Multi-Key Pool & Multi-Provider Automatic Failover Manager for Veril Agent.
 *
 * Each provider (gemini, claude, openai) can hold an array of API keys:
 *   "gemini-api-key": ["token1", "token2", "token3"]
 *
 * When a request hits a rate limit / quota / overload error (HTTP 429/529/503):
 *   1. Put ONLY that specific token (provider + keyIndex) into cooldown.
 *   2. Automatically switch to the next available token in the SAME provider's array.
 *   3. Only when ALL tokens for the current provider are exhausted/in-cooldown,
 *      automatically switch to the next configured provider (e.g. claude or openai).
 */
const {
    loadConfig,
    VALID_PROVIDERS,
    MODEL_CATALOG,
    getProviderApiKeys,
} = require('./config');
const dbg = require('../../autonomous/logger');

const MODEL_PATHS = {
    gemini: '../models/Google',
    claude: '../models/Anthropic',
    openai: '../models/OpenAi',
};

const DEFAULT_PROVIDER_MODELS = {
    gemini: 'gemini-2.5-flash',
    claude: 'claude-sonnet-4-5',
    openai: 'gpt-4o',
};

const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes

// In-memory cooldown map: "<provider>:<keyIndex>" -> { until: number, reason: string }
const keyCooldowns = new Map();

function slotKey(provider, keyIndex = 0) {
    return `${String(provider || '').toLowerCase()}:${Number(keyIndex) || 0}`;
}

function isRateLimitOrQuotaError(err) {
    if (!err) return false;
    const status = Number(err.status || err.statusCode || err.code || err.response?.status || 0);
    if (status === 429 || status === 529 || status === 503) return true;

    const msg = String(err.message || err.error?.message || err || '');
    return /\b(429|529|rate[\s_-]?limit|too many requests|quota|resource[\s_-]?exhausted|insufficient[\s_-]?quota|credit balance|overloaded|capacity|exceeded your current quota|billing hard limit)\b/i.test(msg);
}

function parseCooldownMs(err) {
    const retryAfter = err?.headers?.['retry-after'] || err?.response?.headers?.['retry-after'];
    if (retryAfter) {
        const secs = Number(retryAfter);
        if (!Number.isNaN(secs) && secs > 0) {
            return Math.min(Math.max(secs * 1000, 15000), 30 * 60 * 1000);
        }
    }
    const msg = String(err?.message || '');
    const m = msg.match(/retry(?:\s+in|\s+after)?\s+(\d+(?:\.\d+)?)\s*(s|sec|seconds|m|min|minutes)/i);
    if (m) {
        const val = Number(m[1]);
        const mult = m[2].toLowerCase().startsWith('m') ? 60000 : 1000;
        if (!Number.isNaN(val) && val > 0) {
            return Math.min(Math.max(val * mult, 15000), 30 * 60 * 1000);
        }
    }
    return DEFAULT_COOLDOWN_MS;
}

function markKeyRateLimited(provider, keyIndex, err) {
    const p = String(provider || '').toLowerCase();
    const idx = Number(keyIndex) || 0;
    const ms = parseCooldownMs(err);
    const until = Date.now() + ms;
    const reason = String(err?.message || 'Rate limit / quota reached').slice(0, 200);
    keyCooldowns.set(slotKey(p, idx), { until, reason });
    dbg.warn('FAILOVER', `Provider "${p}" token #${idx + 1} rate-limited — cooldown ${Math.round(ms / 1000)}s (${reason.slice(0, 100)})`);
}

// Backward-compatible alias (marks token #0 if keyIndex omitted)
function markRateLimited(provider, err, keyIndex = 0) {
    markKeyRateLimited(provider, keyIndex, err);
}

function clearCooldown(provider = null, keyIndex = null) {
    if (!provider) {
        keyCooldowns.clear();
        return;
    }
    const p = String(provider).toLowerCase();
    if (keyIndex !== null && keyIndex !== undefined) {
        keyCooldowns.delete(slotKey(p, keyIndex));
        return;
    }
    for (const k of Array.from(keyCooldowns.keys())) {
        if (k.startsWith(`${p}:`)) keyCooldowns.delete(k);
    }
}

function getKeyCooldownRemainingSec(provider, keyIndex = 0) {
    const k = slotKey(provider, keyIndex);
    const rec = keyCooldowns.get(k);
    if (!rec) return 0;
    const rem = Math.ceil((rec.until - Date.now()) / 1000);
    if (rem <= 0) {
        keyCooldowns.delete(k);
        return 0;
    }
    return rem;
}

/**
 * Returns 0 if the provider has at least one ready (non-cooled) key;
 * otherwise returns the shortest remaining cooldown (in seconds) across all its keys.
 */
function getCooldownRemainingSec(provider, config = loadConfig()) {
    const p = String(provider || '').toLowerCase();
    const keys = getProviderApiKeys(p, config);
    const count = keys.length || (p === 'openai' && String(config['openai-base-url'] || '').trim() ? 1 : 0);
    if (count === 0) return 0;
    let minRem = Infinity;
    for (let i = 0; i < count; i++) {
        const rem = getKeyCooldownRemainingSec(p, i);
        if (rem === 0) return 0;
        if (rem < minRem) minRem = rem;
    }
    return minRem === Infinity ? 0 : minRem;
}

function getModelForProvider(provider, config = loadConfig()) {
    const p = String(provider || '').toLowerCase();
    const currentProvider = String(config['current-provider'] || '').toLowerCase();
    const map = config.providerModels || {};
    if (p === currentProvider && config['current-models']) {
        return String(config['current-models']).trim();
    }
    if (map[p] && String(map[p]).trim()) {
        return String(map[p]).trim();
    }
    return DEFAULT_PROVIDER_MODELS[p] || '';
}

function isProviderConfigured(provider, config = loadConfig()) {
    const p = String(provider || '').toLowerCase();
    if (getProviderApiKeys(p, config).length > 0) return true;
    if (p === 'openai' && String(config['openai-base-url'] || '').trim()) return true;
    return false;
}

function getProviderSlots(provider, config = loadConfig()) {
    const p = String(provider || '').toLowerCase();
    const keys = getProviderApiKeys(p, config);
    const baseURL = p === 'openai' ? String(config['openai-base-url'] || '').trim() : '';
    if (keys.length > 0) {
        return keys.map((apiKey, keyIndex) => ({
            provider: p,
            keyIndex,
            keyCount: keys.length,
            apiKey,
            baseURL,
            isLocal: Boolean(baseURL),
        }));
    }
    if (p === 'openai' && baseURL) {
        return [{
            provider: p,
            keyIndex: 0,
            keyCount: 1,
            apiKey: '',
            baseURL,
            isLocal: true,
        }];
    }
    return [];
}

function instantiateProvider(provider, config = loadConfig(), keyIndex = null) {
    const p = String(provider || '').toLowerCase();
    if (!MODEL_PATHS[p]) throw new Error(`Unknown provider "${p}".`);
    const slots = getProviderSlots(p, config);
    if (!slots.length) throw new Error(`API key for "${p}" is not set.`);

    let chosen;
    if (keyIndex !== null && keyIndex !== undefined) {
        chosen = slots[keyIndex] || slots[0];
    } else {
        // Pick first non-cooled key, or earliest expiring
        chosen = slots.find(s => getKeyCooldownRemainingSec(p, s.keyIndex) === 0)
            || [...slots].sort((a, b) => getKeyCooldownRemainingSec(p, a.keyIndex) - getKeyCooldownRemainingSec(p, b.keyIndex))[0];
    }

    const rawModel = getModelForProvider(p, config);
    const modelname = chosen.baseURL ? rawModel : rawModel.toLowerCase();
    if (!modelname) throw new Error(`No model configured for "${p}".`);
    const Model = require(MODEL_PATHS[p]);
    return {
        model: new Model(chosen.apiKey, chosen.baseURL ? { baseURL: chosen.baseURL } : {}),
        modelname,
        provider: p,
        keyIndex: chosen.keyIndex,
        keyCount: chosen.keyCount,
    };
}

/**
 * Return ordered candidate providers that have at least one API key configured.
 * Ready providers (with >=1 non-cooled key) come first starting with current/preferred;
 * if all providers are completely cooled down, returns them sorted by earliest expiry.
 */
function getCandidateProviders(config = loadConfig(), preferredProvider = null) {
    const current = String(preferredProvider || config['current-provider'] || '').toLowerCase();
    const autoFailover = config.autoFailover !== false;

    const configured = VALID_PROVIDERS.filter(p => isProviderConfigured(p, config));
    if (!configured.length) return [];

    const ordered = [];
    if (current && configured.includes(current)) ordered.push(current);
    for (const p of configured) {
        if (!ordered.includes(p)) ordered.push(p);
    }

    if (!autoFailover) {
        return ordered.length ? [ordered[0]] : [];
    }

    const ready = ordered.filter(p => getCooldownRemainingSec(p, config) === 0);
    const cooled = ordered
        .filter(p => getCooldownRemainingSec(p, config) > 0)
        .sort((a, b) => getCooldownRemainingSec(a, config) - getCooldownRemainingSec(b, config));

    return [...ready, ...cooled];
}

/**
 * Return ordered candidate (provider, keyIndex) execution slots:
 *   1. All ready tokens of the preferred/current provider first (token #1 -> #2 -> #3...)
 *   2. Then all ready tokens of the remaining configured providers (if autoFailover is enabled)
 *   3. Finally any cooled-down tokens sorted by earliest cooldown expiry.
 */
function getCandidateSlots(config = loadConfig(), preferredProvider = null) {
    const current = String(preferredProvider || config['current-provider'] || '').toLowerCase();
    const autoFailover = config.autoFailover !== false;

    const configured = VALID_PROVIDERS.filter(p => isProviderConfigured(p, config));
    if (!configured.length) return [];

    const orderedProviders = [];
    if (current && configured.includes(current)) orderedProviders.push(current);
    for (const p of configured) {
        if (!orderedProviders.includes(p)) orderedProviders.push(p);
    }

    const providersToUse = autoFailover ? orderedProviders : [orderedProviders[0]];

    const readySlots = [];
    const cooledSlots = [];

    for (const p of providersToUse) {
        const slots = getProviderSlots(p, config);
        for (const s of slots) {
            const rem = getKeyCooldownRemainingSec(p, s.keyIndex);
            if (rem === 0) readySlots.push(s);
            else cooledSlots.push({ ...s, cooldownRemainingSec: rem });
        }
    }

    cooledSlots.sort((a, b) => a.cooldownRemainingSec - b.cooldownRemainingSec);
    return [...readySlots, ...cooledSlots];
}

function maskApiKey(key) {
    const s = String(key || '').trim();
    if (!s) return '';
    if (s.length <= 8) return '••••';
    return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function buildModelCatalog(config = loadConfig()) {
    const items = MODEL_CATALOG.map(m => ({ ...m, isCustom: false }));
    const exists = (provider, id) => items.some(
        m => m.provider === provider && m.id.toLowerCase() === String(id || '').toLowerCase()
    );

    const curProvider = String(config['current-provider'] || '').toLowerCase();
    const curModel = String(config['current-models'] || '').trim();
    if (curProvider && curModel && VALID_PROVIDERS.includes(curProvider) && !exists(curProvider, curModel)) {
        items.unshift({
            provider: curProvider,
            id: curModel,
            label: curModel,
            tier: 'Custom',
            badge: 'Custom',
            description: 'Custom configured model',
            isCustom: true,
        });
    }

    const provModels = config.providerModels || {};
    for (const p of VALID_PROVIDERS) {
        const m = String(provModels[p] || '').trim();
        if (m && !exists(p, m)) {
            items.push({
                provider: p,
                id: m,
                label: m,
                tier: 'Custom',
                badge: 'Custom',
                description: 'Custom configured model',
                isCustom: true,
            });
        }
    }
    return items;
}

function getProvidersSummary(config = loadConfig()) {
    const current = String(config['current-provider'] || '').toLowerCase();
    const currentModel = String(config['current-models'] || '').trim() || null;

    const providers = VALID_PROVIDERS.map(p => {
        const rawKeys = getProviderApiKeys(p, config);
        const baseURL = p === 'openai' ? String(config['openai-base-url'] || '').trim() : '';
        const keys = rawKeys.map((k, idx) => {
            const rem = getKeyCooldownRemainingSec(p, idx);
            return {
                index: idx,
                masked: maskApiKey(k),
                cooldownRemainingSec: rem,
                status: rem > 0 ? 'cooldown' : 'ready',
            };
        });
        const readyKeyCount = keys.filter(k => k.status === 'ready').length;
        return {
            provider: p,
            hasApiKey: Boolean(rawKeys.length > 0 || baseURL),
            maskedKey: keys[0]?.masked || '',
            keys,
            keyCount: rawKeys.length,
            readyKeyCount: rawKeys.length > 0 ? readyKeyCount : (baseURL ? 1 : 0),
            ...(p === 'openai' ? { baseURL } : {}),
            model: getModelForProvider(p, config),
            defaultModel: DEFAULT_PROVIDER_MODELS[p],
            isCurrent: p === current,
            cooldownRemainingSec: getCooldownRemainingSec(p, config),
        };
    });

    const providerMap = Object.fromEntries(providers.map(p => [p.provider, p]));
    const catalog = buildModelCatalog(config).map(item => {
        const pInfo = providerMap[item.provider] || {};
        return {
            ...item,
            isActive: item.provider === current && item.id.toLowerCase() === String(currentModel || '').toLowerCase(),
            configured: Boolean(pInfo.hasApiKey),
            keyCount: pInfo.keyCount || 0,
            readyKeyCount: pInfo.readyKeyCount || 0,
            cooldownRemainingSec: pInfo.cooldownRemainingSec || 0,
        };
    });

    return {
        currentProvider: current || null,
        currentModel,
        autoFailover: config.autoFailover !== false,
        providers,
        catalog,
    };
}

/**
 * Execute an async LLM call with automatic per-token rotation & cross-provider failover
 * whenever a rate-limit / quota / overload error occurs.
 */
async function callWithFailover(fn, { config = loadConfig(), preferredProvider = null, onFailover = null, instantiate = instantiateProvider } = {}) {
    const slots = getCandidateSlots(config, preferredProvider);
    if (!slots.length) {
        throw new Error('Belum ada provider AI dengan API key yang diatur. Atur dulu di Settings.');
    }

    let lastErr = null;
    for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        let instance;
        try {
            instance = instantiate(slot.provider, config, slot.keyIndex);
        } catch (err) {
            lastErr = err;
            continue;
        }

        try {
            const result = await fn(instance);
            return {
                result,
                provider: instance.provider,
                modelname: instance.modelname,
                keyIndex: slot.keyIndex,
                keyCount: slot.keyCount,
            };
        } catch (err) {
            lastErr = err;
            const isLimit = isRateLimitOrQuotaError(err);
            const hasNext = i < slots.length - 1;

            if (isLimit) {
                markKeyRateLimited(slot.provider, slot.keyIndex, err);
                if (hasNext) {
                    const nextSlot = slots[i + 1];
                    const nextModel = getModelForProvider(nextSlot.provider, config);
                    const sameProvider = nextSlot.provider === slot.provider;
                    if (sameProvider) {
                        dbg.ok('FAILOVER', `Token rotation ${slot.provider} #${slot.keyIndex + 1} → #${nextSlot.keyIndex + 1} (${instance.modelname})`);
                    } else {
                        dbg.ok('FAILOVER', `All ${slot.provider} tokens exhausted — switching to ${nextSlot.provider} (${nextModel}, token #${nextSlot.keyIndex + 1})`);
                    }
                    if (typeof onFailover === 'function') {
                        onFailover({
                            type: sameProvider ? 'token' : 'provider',
                            fromProvider: slot.provider,
                            fromModel: instance.modelname,
                            fromKeyIndex: slot.keyIndex,
                            toProvider: nextSlot.provider,
                            toModel: nextModel,
                            toKeyIndex: nextSlot.keyIndex,
                            reason: String(err.message || 'Rate limit').slice(0, 160),
                        });
                    }
                    continue;
                }
            }
            throw err;
        }
    }

    throw lastErr || new Error('All configured AI providers and tokens failed.');
}

/**
 * Streaming helper with automatic per-token rotation & cross-provider failover
 * before the first chunk is emitted.
 */
async function* streamWithFailover(streamFactory, { config = loadConfig(), preferredProvider = null, onFailover = null, instantiate = instantiateProvider } = {}) {
    const slots = getCandidateSlots(config, preferredProvider);
    if (!slots.length) {
        throw new Error('Belum ada provider AI dengan API key yang diatur. Atur dulu di Settings.');
    }

    let lastErr = null;
    for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        let instance;
        try {
            instance = instantiate(slot.provider, config, slot.keyIndex);
        } catch (err) {
            lastErr = err;
            continue;
        }

        let yieldedAny = false;
        try {
            for await (const chunk of streamFactory(instance)) {
                yieldedAny = true;
                yield chunk;
            }
            return;
        } catch (err) {
            lastErr = err;
            const isLimit = isRateLimitOrQuotaError(err);
            const hasNext = i < slots.length - 1;
            if (isLimit && !yieldedAny) {
                markKeyRateLimited(slot.provider, slot.keyIndex, err);
                if (hasNext) {
                    const nextSlot = slots[i + 1];
                    const nextModel = getModelForProvider(nextSlot.provider, config);
                    const sameProvider = nextSlot.provider === slot.provider;
                    if (sameProvider) {
                        dbg.ok('FAILOVER', `Stream token rotation ${slot.provider} #${slot.keyIndex + 1} → #${nextSlot.keyIndex + 1}`);
                    } else {
                        dbg.ok('FAILOVER', `Stream failover ${slot.provider} → ${nextSlot.provider} (${nextModel})`);
                    }
                    if (typeof onFailover === 'function') {
                        onFailover({
                            type: sameProvider ? 'token' : 'provider',
                            fromProvider: slot.provider,
                            fromModel: instance.modelname,
                            fromKeyIndex: slot.keyIndex,
                            toProvider: nextSlot.provider,
                            toModel: nextModel,
                            toKeyIndex: nextSlot.keyIndex,
                            reason: String(err.message || 'Rate limit').slice(0, 160),
                        });
                    }
                    continue;
                }
            }
            throw err;
        }
    }

    throw lastErr || new Error('All configured AI providers and tokens failed.');
}

module.exports = {
    isRateLimitOrQuotaError,
    markRateLimited,
    markKeyRateLimited,
    clearCooldown,
    getCooldownRemainingSec,
    getKeyCooldownRemainingSec,
    getModelForProvider,
    isProviderConfigured,
    getProviderSlots,
    instantiateProvider,
    getCandidateProviders,
    getCandidateSlots,
    getProvidersSummary,
    buildModelCatalog,
    maskApiKey,
    callWithFailover,
    streamWithFailover,
    DEFAULT_PROVIDER_MODELS,
};
