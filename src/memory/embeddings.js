'use strict';

/**
 * Semantic Embedding & Vector Scoring Engine for Veril Memory.
 *
 * - Provides an instant, zero-dependency local character n-gram hashed vector scorer
 *   so morphological/partial/bilingual matches boost recall with 0ms latency offline.
 * - Optionally caches dense neural embeddings (Gemini `text-embedding-004` or
 *   OpenAI/Ollama `embeddings.create`) in `data/memory-embeddings.json` when warmed.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_CACHE_FILE = path.join(__dirname, '../../data/memory-embeddings.json');
const LOCAL_DIMS = 128;

function hashText(text) {
    return crypto.createHash('sha256').update(String(text || '').trim().toLowerCase()).digest('hex').slice(0, 24);
}

function fnv1a(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}

/**
 * Compute a normalized local hashed subword/character-ngram vector (works offline, fast).
 */
function localCharNgramVector(text, dims = LOCAL_DIMS) {
    const vec = new Float32Array(dims);
    const clean = String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!clean) return vec;

    const words = clean.split(' ').filter(w => w.length >= 2);
    for (const w of words) {
        // Whole word weight
        const wh = fnv1a(`w:${w}`);
        vec[wh % dims] += (wh & 1 ? 1.5 : -1.5);

        // Character 3-grams & 4-grams capture stems/typos/morphological variants
        const padded = `^${w}$`;
        for (let n = 3; n <= 4; n++) {
            for (let i = 0; i <= padded.length - n; i++) {
                const gram = padded.slice(i, i + n);
                const gh = fnv1a(gram);
                vec[gh % dims] += (gh & 1 ? 0.6 : -0.6);
            }
        }
    }

    let norm = 0;
    for (let i = 0; i < dims; i++) norm += vec[i] * vec[i];
    norm = Math.sqrt(norm);
    if (norm > 0) {
        for (let i = 0; i < dims; i++) vec[i] /= norm;
    }
    return vec;
}

function cosineSimilarity(a, b) {
    if (!a || !b || a.length !== b.length || a.length === 0) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 0 ? dot / denom : 0;
}

function loadEmbeddingCache(cacheFile = DEFAULT_CACHE_FILE) {
    try {
        if (!fs.existsSync(cacheFile)) return {};
        const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function saveEmbeddingCache(cache, cacheFile = DEFAULT_CACHE_FILE) {
    try {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        fs.writeFileSync(cacheFile, JSON.stringify(cache), 'utf8');
    } catch { /* non-fatal */ }
}

/**
 * Create a synchronous `vectorScorer(query, item)` compatible with `retrieveMemories()`.
 * Uses cached dense embeddings when both query and item are cached, otherwise falls back
 * to the fast local hashed n-gram cosine similarity.
 */
function createDefaultVectorScorer({ cacheFile = DEFAULT_CACHE_FILE, weight = 1.6 } = {}) {
    const cache = loadEmbeddingCache(cacheFile);
    const localQueryCache = new Map();

    return function vectorScorer(query, item) {
        const q = String(query || '').trim();
        if (!q || !item) return 0;
        const itemText = `${item.key || ''} ${item.content || ''} ${(item.tags || []).join(' ')}`.trim();
        if (!itemText) return 0;

        // 1. Prefer cached dense neural embeddings if available for both query & item
        const qHash = hashText(q);
        const iHash = hashText(itemText);
        if (Array.isArray(cache[qHash]) && Array.isArray(cache[iHash])) {
            const sim = Math.max(0, cosineSimilarity(cache[qHash], cache[iHash]));
            return Number((sim * weight * 1.5).toFixed(4));
        }

        // 2. Zero-latency local hashed n-gram cosine similarity
        let qVec = localQueryCache.get(q);
        if (!qVec) {
            qVec = localCharNgramVector(q);
            if (localQueryCache.size > 64) localQueryCache.clear();
            localQueryCache.set(q, qVec);
        }
        const iVec = localCharNgramVector(itemText);
        const sim = Math.max(0, cosineSimilarity(qVec, iVec));
        return sim > 0.12 ? Number((sim * weight).toFixed(4)) : 0;
    };
}

const { getPrimaryApiKey } = require('../agents/utils/config');

/**
 * Optional async dense embedding helper (uses Gemini or OpenAI/Ollama when configured).
 */
async function embedText(text, config = {}) {
    const clean = String(text || '').trim();
    if (!clean) return null;

    const geminiKey = getPrimaryApiKey('gemini', config);
    if (geminiKey) {
        const { GoogleGenAI } = require('@google/genai');
        const ai = new GoogleGenAI({ apiKey: geminiKey });
        const res = await ai.models.embedContent({
            model: config.embeddingModel || 'text-embedding-004',
            contents: clean,
        });
        const values = res?.embeddings?.[0]?.values || res?.embedding?.values;
        if (Array.isArray(values) && values.length) return values;
    }

    const openaiKey = getPrimaryApiKey('openai', config);
    if (openaiKey || config['openai-base-url']) {
        const { OpenAI } = require('openai');
        const client = new OpenAI({
            apiKey: openaiKey || 'local-no-key',
            ...(config['openai-base-url'] ? { baseURL: String(config['openai-base-url']).trim() } : {}),
        });
        const res = await client.embeddings.create({
            model: config.embeddingModel || (config['openai-base-url'] ? 'nomic-embed-text' : 'text-embedding-3-small'),
            input: clean,
        });
        const values = res?.data?.[0]?.embedding;
        if (Array.isArray(values) && values.length) return values;
    }

    return null;
}

async function warmMemoryEmbeddings(records = [], config = {}, cacheFile = DEFAULT_CACHE_FILE) {
    const cache = loadEmbeddingCache(cacheFile);
    let added = 0;
    for (const item of records) {
        const itemText = `${item.key || ''} ${item.content || ''} ${(item.tags || []).join(' ')}`.trim();
        if (!itemText) continue;
        const h = hashText(itemText);
        if (Array.isArray(cache[h])) continue;
        try {
            const vec = await embedText(itemText, config);
            if (vec) {
                cache[h] = vec;
                added++;
            }
        } catch {
            break; // stop warming on API/network error
        }
    }
    if (added > 0) saveEmbeddingCache(cache, cacheFile);
    return { added, totalCached: Object.keys(cache).length };
}

module.exports = {
    localCharNgramVector,
    cosineSimilarity,
    createDefaultVectorScorer,
    embedText,
    warmMemoryEmbeddings,
    hashText,
    DEFAULT_CACHE_FILE,
};
