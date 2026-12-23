'use strict';

/**
 * Backward-compatible facade over Veril's Memory Intelligence Engine (`src/memory/engine.js`).
 * Preserves all existing exports (`remember`, `recall`, `listMemories`, `forget`,
 * `getMemoryContextString`, `MEMORY_FILE`) while exposing full lifecycle intelligence.
 */
const { memoryEngine, MemoryIntelligenceEngine, MemoryConcurrencyError, CATEGORIES, CONFIDENCE, STATUSES } = require('../memory/engine');

const MEMORY_FILE = memoryEngine.filePath;

function remember(opts) {
    return memoryEngine.remember(opts);
}

function recall(query = '', limit = 10, extra = {}) {
    return memoryEngine.recall(query, limit, extra);
}

function listMemories(limit = 30, extra = {}) {
    return memoryEngine.list({ limit, ...extra });
}

function forget(id, actor = 'user') {
    return memoryEngine.forget(id, actor);
}

function getMemoryContextString(limit = 8, opts = {}) {
    return memoryEngine.buildContextPrompt({ limit, ...opts });
}

module.exports = {
    remember,
    recall,
    listMemories,
    forget,
    getMemoryContextString,
    MEMORY_FILE,
    memoryEngine,
    MemoryIntelligenceEngine,
    MemoryConcurrencyError,
    CATEGORIES,
    CONFIDENCE,
    STATUSES,
};
