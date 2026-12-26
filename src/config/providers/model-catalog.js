'use strict';

const { VALID_PROVIDERS } = require('../defaults');

const MODEL_CATALOG = [
    // Gemini
    { provider: 'gemini', id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', tier: 'Fast', badge: 'Default', description: 'Fast & balanced everyday model' },
    { provider: 'gemini', id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', tier: 'Latest', badge: 'New', description: 'Latest Gemini flash model' },
    // Claude
    { provider: 'claude', id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', tier: 'Balanced', badge: 'Popular', description: 'Strong coding & agent workflows' },
    { provider: 'claude', id: 'claude-opus-4-5', label: 'Claude Opus 4.5', tier: 'Max', badge: 'Pro', description: 'Highest capability for hard tasks' },
    { provider: 'claude', id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', tier: 'Fast', badge: '', description: 'Low-latency lightweight Claude' },
    // OpenAI
    { provider: 'openai', id: 'gpt-4o', label: 'GPT-4o', tier: 'Flagship', badge: '', description: 'Versatile multimodal flagship' },
    { provider: 'openai', id: 'gpt-4.1', label: 'GPT-4.1', tier: 'Coding', badge: 'New', description: 'Tuned for coding & tool calling' },
    { provider: 'openai', id: 'gpt-4o-mini', label: 'GPT-4o Mini', tier: 'Fast', badge: '', description: 'Fast & cost-efficient' },
    { provider: 'openai', id: 'o3-mini', label: 'o3-mini', tier: 'Reasoning', badge: '', description: 'Compact reasoning model' },
];

function buildModelCatalog(config = {}) {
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

module.exports = {
    MODEL_CATALOG,
    buildModelCatalog,
};
