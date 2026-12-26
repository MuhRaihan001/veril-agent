'use strict';

const { VALID_PROVIDERS, DEFAULT_PROVIDER_MODELS, DEFAULT_CONFIG } = require('./defaults');
const { CONFIG_PATH, EXAMPLE_PATH, ensureConfig, loadConfig, saveConfig } = require('./config-store');
const { isValidProvider, assertValidProvider } = require('./validation');
const { MODEL_CATALOG, buildModelCatalog } = require('./providers/model-catalog');
const apiKeyManager = require('./providers/api-key-manager');
const { getModelForProvider, isProviderConfigured, getProviderSlots } = require('./providers/provider-config');

function getProviderApiKeys(provider, config = loadConfig()) {
    return apiKeyManager.getProviderApiKeys(provider, config);
}

function getPrimaryApiKey(provider, config = loadConfig()) {
    return apiKeyManager.getPrimaryApiKey(provider, config);
}

module.exports = {
    // Store
    CONFIG_PATH,
    EXAMPLE_PATH,
    ensureConfig,
    loadConfig,
    saveConfig,
    // Defaults & Validation
    VALID_PROVIDERS,
    DEFAULT_PROVIDER_MODELS,
    DEFAULT_CONFIG,
    isValidProvider,
    assertValidProvider,
    // Model catalog
    MODEL_CATALOG,
    buildModelCatalog,
    // API key pool management
    normalizeApiKeys: apiKeyManager.normalizeApiKeys,
    parseApiKeysInput: apiKeyManager.parseApiKeysInput,
    maskApiKey: apiKeyManager.maskApiKey,
    getProviderApiKeys,
    getPrimaryApiKey,
    // Provider config helpers
    getModelForProvider,
    isProviderConfigured,
    getProviderSlots,
};
