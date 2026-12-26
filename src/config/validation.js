'use strict';

const { VALID_PROVIDERS } = require('./defaults');

function isValidProvider(provider) {
    return VALID_PROVIDERS.includes(String(provider || '').toLowerCase().trim());
}

function assertValidProvider(provider) {
    const p = String(provider || '').toLowerCase().trim();
    if (!VALID_PROVIDERS.includes(p)) {
        throw new Error(`Unknown provider "${provider}".`);
    }
    return p;
}

module.exports = {
    isValidProvider,
    assertValidProvider,
};
