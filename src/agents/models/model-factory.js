'use strict';

const { loadConfig, getPrimaryApiKey } = require('../utils/config');

const MODEL_PATHS = {
    gemini: './Google',
    claude: './Anthropic',
    openai: './OpenAi',
};

/**
 * Centralized model factory used by agent.js, loop.js, response.js, and failover.js.
 * Eliminates duplicated provider resolution and SDK instantiation logic.
 */
function createModelInstance(provider, { apiKey = '', baseURL = '' } = {}) {
    const p = String(provider || '').toLowerCase();
    if (!MODEL_PATHS[p]) {
        throw new Error(`Unknown provider "${provider}".`);
    }
    const Model = require(MODEL_PATHS[p]);
    const opts = (p === 'openai' && baseURL) ? { baseURL } : {};
    return new Model(apiKey, opts);
}

function buildModelFromConfig(config = loadConfig()) {
    const rawModel = String(config['current-models'] || '').trim();
    const currentProvider = String(config['current-provider'] || '').toLowerCase();

    if (!rawModel) {
        throw new Error('No model selected in config.json.');
    }
    if (!MODEL_PATHS[currentProvider]) {
        throw new Error(`Unknown provider "${currentProvider}".`);
    }

    const apiKey = getPrimaryApiKey(currentProvider, config);
    const baseURL = currentProvider === 'openai' ? String(config['openai-base-url'] || '').trim() : '';
    if (!apiKey && !baseURL) {
        throw new Error(`API key for "${currentProvider}" is not set.`);
    }

    const modelname = baseURL ? rawModel : rawModel.toLowerCase();
    const model = createModelInstance(currentProvider, { apiKey, baseURL });
    return { model, modelname, provider: currentProvider, currentProvider };
}

module.exports = {
    MODEL_PATHS,
    createModelInstance,
    buildModelFromConfig,
};
