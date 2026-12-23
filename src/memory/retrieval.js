'use strict';

/**
 * Provider-Agnostic Intelligent Memory Retrieval Engine.
 * Ranks memories using lexical/semantic similarity, recency, confidence reliability,
 * category/project affinity, and an optional pluggable `vectorScorer(query, item)`.
 * Enforces strict project isolation so one project never leaks into another.
 */
const { CONFIDENCE, STATUSES } = require('./schema');

const STOPWORDS = new Set([
    'the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'on', 'for', 'with', 'is', 'are', 'was', 'were',
    'that', 'this', 'it', 'by', 'from', 'at', 'as', 'be', 'dan', 'yang', 'di', 'ke', 'dari', 'untuk', 'pada',
]);

const CONFIDENCE_WEIGHT = Object.freeze({
    [CONFIDENCE.VERIFIED]: 1.3,
    [CONFIDENCE.INFERRED]: 1.0,
    [CONFIDENCE.ASSUMPTION]: 0.72,
    [CONFIDENCE.STALE]: 0.4,
});

function tokenize(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9_/-]+/g, ' ')
        .split(/\s+/)
        .filter(w => w.length >= 2 && !STOPWORDS.has(w));
}

function jaccardSimilarity(tokensA, tokensB) {
    if (!tokensA.length || !tokensB.length) return 0;
    const setA = new Set(tokensA);
    const setB = new Set(tokensB);
    let inter = 0;
    for (const t of setA) {
        if (setB.has(t)) inter++;
    }
    const union = setA.size + setB.size - inter;
    return union > 0 ? inter / union : 0;
}

function recencyFactor(isoTs, nowMs = Date.now()) {
    const ts = new Date(isoTs || nowMs).getTime();
    if (!Number.isFinite(ts)) return 0.5;
    const days = Math.max(0, (nowMs - ts) / (24 * 60 * 60 * 1000));
    // Smooth exponential decay (half-life ~21 days, floor at 0.35 so durable facts stay findable)
    return Math.max(0.35, Math.exp(-days / 30));
}

/**
 * Retrieve and rank memories relevant to the given query & context.
 */
function retrieveMemories(records, {
    query = '',
    category = null,
    projectId = null,
    confidence = null,
    since = null,
    until = null,
    includeArchived = false,
    limit = 10,
    vectorScorer = null,
    nowMs = Date.now(),
} = {}) {
    let pool = (Array.isArray(records) ? records : []).filter(m => {
        if (!includeArchived && m.status !== STATUSES.ACTIVE) return false;
        // Strict project isolation:
        // If projectId is provided, allow global memories (projectId === null) + matching projectId ONLY.
        // If projectId is NOT provided, exclude private project-scoped memories unless explicitly requested.
        if (projectId) {
            if (m.projectId && m.projectId !== projectId) return false;
        } else if (m.projectId && category !== 'PROJECT') {
            return false;
        }
        if (category && m.category !== String(category).toUpperCase()) return false;
        if (confidence && m.confidence !== String(confidence).toUpperCase()) return false;
        if (since) {
            const sMs = new Date(since).getTime();
            if (Number.isFinite(sMs) && new Date(m.updatedAt).getTime() < sMs) return false;
        }
        if (until) {
            const uMs = new Date(until).getTime();
            if (Number.isFinite(uMs) && new Date(m.updatedAt).getTime() > uMs) return false;
        }
        return true;
    });

    const cleanQuery = String(query || '').trim().toLowerCase();
    const queryTokens = tokenize(cleanQuery);

    const scored = pool.map(item => {
        const hay = `${item.key || ''} ${item.content} ${(item.tags || []).join(' ')}`.toLowerCase();
        const itemTokens = tokenize(hay);

        let lexical = 0;
        if (queryTokens.length > 0) {
            const jacc = jaccardSimilarity(queryTokens, itemTokens);
            let termHits = 0;
            for (const qt of queryTokens) {
                if (hay.includes(qt)) termHits += 1;
                if (item.key && item.key.toLowerCase().includes(qt)) termHits += 1.5;
                if ((item.tags || []).some(tg => tg.includes(qt))) termHits += 1.2;
            }
            lexical = (termHits / queryTokens.length) + jacc * 2.0;
            if (hay.includes(cleanQuery)) lexical += 1.5;
        } else {
            // No query -> rank by recency + confidence + project affinity
            lexical = 1.0;
        }

        const vectorBoost = typeof vectorScorer === 'function' ? Number(vectorScorer(cleanQuery, item) || 0) : 0;
        const confMul = CONFIDENCE_WEIGHT[item.confidence] ?? 1.0;
        const recMul = recencyFactor(item.updatedAt, nowMs);
        const projBoost = (projectId && item.projectId === projectId) ? 1.35 : 1.0;
        const score = Number(((lexical + vectorBoost) * confMul * recMul * projBoost * (item.relevance || 1)).toFixed(4));

        const warnings = [];
        if (item.confidence === CONFIDENCE.STALE) warnings.push('STALE: may be outdated');
        if (item.contradictsId) warnings.push(`CONTRADICTION: conflicts with ${item.contradictsId}`);

        return { item, score, lexical, warnings };
    });

    const filtered = queryTokens.length > 0
        ? scored.filter(x => x.lexical > 0 || x.score > 0.1)
        : scored;

    filtered.sort((a, b) => b.score - a.score);
    return filtered.slice(0, Math.min(Math.max(Number(limit) || 10, 1), 100));
}

module.exports = {
    tokenize,
    jaccardSimilarity,
    retrieveMemories,
};
