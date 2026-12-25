'use strict';

/**
 * Multi-Provider Rate-Limit Detection & Automatic Failover Manager for Veril Agent.
 *
 * When the active LLM provider hits a rate limit / quota / overload error (HTTP 429/529/503),
 * Veril puts that provider into temporary cooldown, switches to the next configured provider
 * (Gemini / Claude / OpenAI) that has an API key, and continues the unfinished task seamlessly.
 */
const { loadConfig, VALID_PROVIDERS } = require('./config');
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

// In-memory cooldown map: provider -> { until: number, reason: string }
const cooldowns = new Map();

function isRateLimitOrQuotaError(err) {
    if (!err) return false;
    const status = Number(err.status || err.statusCode || err.code || err.response?.status || 0);
    if (status === 429 || status === 529 || status === 503) return true;

    const msg = String(err.message || err.error?.message || err || '');
    return /\b(429|529|rate[\s_-]?limit|too many requests|quota|resource[\s_-]?exhausted|insufficient[\s_-]?quota|credit balance|overloaded|capacity|exceeded your current quota)\b/i.test(msg);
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

function markRateLimited(provider, err) {
    const key = String(provider || '').toLowerCase();
    const ms = parseCooldownMs(err);
    const until = Date.now() + ms;
    const reason = String(err?.message || 'Rate limit / quota reached').slice(0, 200);
    cooldowns.set(key, { until, reason });
    dbg.warn('FAILOVER', `Provider "${key}" rate-limited — cooldown ${Math.round(ms / 1000)}s (${reason.slice(0, 100)})`);
}

function clearCooldown(provider = null) {
    if (provider) cooldowns.delete(String(provider).toLowerCase());
    else cooldowns.clear();
}

function getCooldownRemainingSec(provider) {
    const rec = cooldowns.get(String(provider || '').toLowerCase());
    if (!rec) return 0;
    const rem = Math.ceil((rec.until - Date.now()) / 1000);
    if (rem <= 0) {
        cooldowns.delete(String(provider || '').toLowerCase());
        return 0;
    }
    return rem;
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
    if (String(config[`${p}-api-key`] || '').trim()) return true;
    if (p === 'openai' && String(config['openai-base-url'] || '').trim()) return true;
    return false;
}

function instantiateProvider(provider, config = loadConfig()) {
    const p = String(provider || '').toLowerCase();
    if (!MODEL_PATHS[p]) throw new Error(`Unknown provider "${p}".`);
    const apiKey = String(config[`${p}-api-key`] || '').trim();
    const baseURL = p === 'openai' ? String(config['openai-base-url'] || '').trim() : '';
    if (!apiKey && !baseURL) throw new Error(`API key for "${p}" is not set.`);
    const rawModel = getModelForProvider(p, config);
    const modelname = baseURL ? rawModel : rawModel.toLowerCase();
    if (!modelname) throw new Error(`No model configured for "${p}".`);
    const Model = require(MODEL_PATHS[p]);
    return { model: new Model(apiKey, baseURL ? { baseURL } : {}), modelname, provider: p };
}

/**
 * Return ordered candidate providers that have an API key configured.
 * Active non-cooled-down providers come first (starting with current-provider);
 * if all providers are in cooldown, returns them sorted by earliest expiry.
 */
function getCandidateProviders(config = loadConfig(), preferredProvider = null) {
    const current = String(preferredProvider || config['current-provider'] || '').toLowerCase();
    const autoFailover = config.autoFailover !== false;

    const configured = VALID_PROVIDERS.filter(p => isProviderConfigured(p, config));
    if (!configured.length) return [];

    // Order: preferred/current first, then remaining configured providers
    const ordered = [];
    if (current && configured.includes(current)) ordered.push(current);
    for (const p of configured) {
        if (!ordered.includes(p)) ordered.push(p);
    }

    if (!autoFailover) {
        return ordered.length ? [ordered[0]] : [];
    }

    const ready = ordered.filter(p => getCooldownRemainingSec(p) === 0);
    const cooled = ordered
        .filter(p => getCooldownRemainingSec(p) > 0)
        .sort((a, b) => getCooldownRemainingSec(a) - getCooldownRemainingSec(b));

    return [...ready, ...cooled];
}

function maskApiKey(key) {
    const s = String(key || '').trim();
    if (!s) return '';
    if (s.length <= 8) return '••••';
    return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function getProvidersSummary(config = loadConfig()) {
    const current = String(config['current-provider'] || '').toLowerCase();
    return {
        currentProvider: current || null,
        currentModel: config['current-models'] || null,
        autoFailover: config.autoFailover !== false,
        providers: VALID_PROVIDERS.map(p => {
            const rawKey = String(config[`${p}-api-key`] || '').trim();
            const baseURL = p === 'openai' ? String(config['openai-base-url'] || '').trim() : '';
            return {
                provider: p,
                hasApiKey: Boolean(rawKey || baseURL),
                maskedKey: maskApiKey(rawKey),
                ...(p === 'openai' ? { baseURL } : {}),
                model: getModelForProvider(p, config),
                defaultModel: DEFAULT_PROVIDER_MODELS[p],
                isCurrent: p === current,
                cooldownRemainingSec: getCooldownRemainingSec(p),
            };
        }),
    };
}

/**
 * Execute an async LLM call with automatic failover across configured providers
 * whenever a rate-limit / quota / overload error occurs.
 */
async function callWithFailover(fn, { config = loadConfig(), preferredProvider = null, onFailover = null, instantiate = instantiateProvider } = {}) {
    const candidates = getCandidateProviders(config, preferredProvider);
    if (!candidates.length) {
        throw new Error('Belum ada provider AI dengan API key yang diatur. Atur dulu di Settings.');
    }

    let lastErr = null;
    for (let i = 0; i < candidates.length; i++) {
        const provider = candidates[i];
        let instance;
        try {
            instance = instantiate(provider, config);
        } catch (err) {
            lastErr = err;
            continue;
        }

        try {
            const result = await fn(instance);
            return { result, provider: instance.provider, modelname: instance.modelname };
        } catch (err) {
            lastErr = err;
            const isLimit = isRateLimitOrQuotaError(err);
            const hasNext = i < candidates.length - 1;

            if (isLimit) {
                markRateLimited(provider, err);
                if (hasNext) {
                    const nextProvider = candidates[i + 1];
                    const nextModel = getModelForProvider(nextProvider, config);
                    dbg.ok('FAILOVER', `Switching ${provider} (${instance.modelname}) → ${nextProvider} (${nextModel}) to continue task`);
                    if (typeof onFailover === 'function') {
                        onFailover({
                            fromProvider: provider,
                            fromModel: instance.modelname,
                            toProvider: nextProvider,
                            toModel: nextModel,
                            reason: String(err.message || 'Rate limit').slice(0, 160),
                        });
                    }
                    continue;
                }
            }
            throw err;
        }
    }

    throw lastErr || new Error('All configured AI providers failed.');
}

/**
 * Streaming helper with automatic failover before the first chunk is emitted.
 */
async function* streamWithFailover(streamFactory, { config = loadConfig(), preferredProvider = null, onFailover = null } = {}) {
    const candidates = getCandidateProviders(config, preferredProvider);
    if (!candidates.length) {
        throw new Error('Belum ada provider AI dengan API key yang diatur. Atur dulu di Settings.');
    }

    let lastErr = null;
    for (let i = 0; i < candidates.length; i++) {
        const provider = candidates[i];
        let instance;
        try {
            instance = instantiateProvider(provider, config);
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
            const hasNext = i < candidates.length - 1;
            if (isLimit && !yieldedAny) {
                markRateLimited(provider, err);
                if (hasNext) {
                    const nextProvider = candidates[i + 1];
                    const nextModel = getModelForProvider(nextProvider, config);
                    dbg.ok('FAILOVER', `Stream failover ${provider} → ${nextProvider} (${nextModel})`);
                    if (typeof onFailover === 'function') {
                        onFailover({ fromProvider: provider, toProvider: nextProvider, toModel: nextModel, reason: err.message });
                    }
                    continue;
                }
            }
            throw err;
        }
    }

    throw lastErr || new Error('All configured AI providers failed.');
}

module.exports = {
    isRateLimitOrQuotaError,
    markRateLimited,
    clearCooldown,
    getCooldownRemainingSec,
    getModelForProvider,
    instantiateProvider,
    getCandidateProviders,
    getProvidersSummary,
    callWithFailover,
    streamWithFailover,
    DEFAULT_PROVIDER_MODELS,
};
