'use strict';

/**
 * Memory Intelligence Schema, Validation, Security Sanitization & Migration.
 * - 5 Categories: EPISODIC, SEMANTIC, PROCEDURAL, PROJECT, PREFERENCE
 * - 4 Confidence levels: VERIFIED, INFERRED, ASSUMPTION, STALE
 * - Category-aware expiration policies (no arbitrary blanket TTLs)
 * - Secret blocking & prompt-injection sanitization
 */
const crypto = require('crypto');

const CATEGORIES = Object.freeze({
    EPISODIC: 'EPISODIC',
    SEMANTIC: 'SEMANTIC',
    PROCEDURAL: 'PROCEDURAL',
    PROJECT: 'PROJECT',
    PREFERENCE: 'PREFERENCE',
});

const CONFIDENCE = Object.freeze({
    VERIFIED: 'VERIFIED',
    INFERRED: 'INFERRED',
    ASSUMPTION: 'ASSUMPTION',
    STALE: 'STALE',
});

const STATUSES = Object.freeze({
    ACTIVE: 'active',
    ARCHIVED: 'archived',
    SUPERSEDED: 'superseded',
    EXPIRED: 'expired',
});

const EXPIRATION_POLICIES = Object.freeze({
    temporary: { ttlMs: 24 * 60 * 60 * 1000, autoExpire: true },       // 24 hours
    time_sensitive: { ttlMs: 14 * 24 * 60 * 60 * 1000, autoExpire: true }, // 14 days
    long_term: { ttlMs: null, autoExpire: false },                      // never auto-expires
    project_scoped: { ttlMs: null, autoExpire: false },                 // tied to project lifecycle
});

const SECRET_PATTERNS = [
    /\bsk-[a-zA-Z0-9_-]{16,}\b/,
    /\bghp_[a-zA-Z0-9]{20,}\b/,
    /\bAIza[0-9A-Za-z_-]{20,}\b/,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /\bBearer\s+[A-Za-z0-9._-]{20,}\b/i,
    /\b(?:api[_-]?key|secret|password|access[_-]?token|refresh[_-]?token)\s*[:=]\s*['"]?[A-Za-z0-9._-]{16,}/i,
];

const INJECTION_PATTERNS = [
    /ignore\s+(?:all\s+)?previous\s+instructions/gi,
    /disregard\s+(?:all\s+)?(?:prior|previous)\s+instructions/gi,
    /^\s*(?:system|assistant|developer)\s*:/gim,
    /<\|im_start\|>|<\|im_end\|>|<\/?system>/gi,
];

function containsSecret(text) {
    return SECRET_PATTERNS.some(re => re.test(String(text || '')));
}

function sanitizeForPrompt(text) {
    let clean = String(text || '').replace(/\r?\n+/g, ' ').trim();
    for (const re of INJECTION_PATTERNS) {
        clean = clean.replace(re, '[sanitized]');
    }
    return clean.slice(0, 500);
}

function defaultExpirationPolicy(category, confidence) {
    if (confidence === CONFIDENCE.ASSUMPTION) return 'temporary';
    if (category === CATEGORIES.EPISODIC) return 'time_sensitive';
    if (category === CATEGORIES.PROJECT) return 'project_scoped';
    return 'long_term';
}

function computeExpiresAt(policyName, baseMs = Date.now()) {
    const pol = EXPIRATION_POLICIES[policyName] || EXPIRATION_POLICIES.long_term;
    if (!pol.autoExpire || !pol.ttlMs) return null;
    return new Date(baseMs + pol.ttlMs).toISOString();
}

function normalizeCategory(cat) {
    const c = String(cat || 'SEMANTIC').trim().toUpperCase();
    return CATEGORIES[c] ? c : CATEGORIES.SEMANTIC;
}

function normalizeConfidence(conf, source = 'agent') {
    const c = String(conf || '').trim().toUpperCase();
    // Never silently promote an AI-inferred/consolidated summary to VERIFIED
    if (source === 'ai-inference' || source === 'consolidation') {
        return c === CONFIDENCE.ASSUMPTION ? CONFIDENCE.ASSUMPTION : CONFIDENCE.INFERRED;
    }
    if (CONFIDENCE[c]) return c;
    if (['user', 'web-ui', 'api', 'cli', 'autonomous-task'].includes(source)) return CONFIDENCE.VERIFIED;
    return CONFIDENCE.INFERRED;
}

/**
 * Migrate or normalize any legacy or v2 memory record into the canonical schema.
 */
function normalizeMemoryRecord(raw) {
    if (!raw || typeof raw !== 'object' || !raw.content) return null;
    const now = new Date().toISOString();
    const source = String(raw.source || 'agent');
    const category = normalizeCategory(raw.category);
    const confidence = raw.confidence && CONFIDENCE[String(raw.confidence).toUpperCase()]
        ? String(raw.confidence).toUpperCase()
        : normalizeConfidence('', source);
    const expirationPolicy = EXPIRATION_POLICIES[raw.expirationPolicy]
        ? raw.expirationPolicy
        : defaultExpirationPolicy(category, confidence);

    const createdAt = raw.createdAt || now;
    const createdMs = new Date(createdAt).getTime();

    return {
        id: raw.id || `mem_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        key: raw.key ? String(raw.key).trim() : null,
        category,
        content: String(raw.content).trim(),
        tags: Array.isArray(raw.tags)
            ? [...new Set(raw.tags.map(t => String(t).toLowerCase().trim()).filter(Boolean))]
            : [],
        source,
        provenance: raw.provenance || source,
        confidence,
        status: Object.values(STATUSES).includes(raw.status) ? raw.status : STATUSES.ACTIVE,
        relevance: typeof raw.relevance === 'number' ? raw.relevance : 1.0,
        projectId: raw.projectId || null,
        taskId: raw.taskId || null,
        expirationPolicy,
        expiresAt: raw.expiresAt !== undefined
            ? raw.expiresAt
            : computeExpiresAt(expirationPolicy, Number.isFinite(createdMs) ? createdMs : Date.now()),
        createdAt,
        updatedAt: raw.updatedAt || createdAt,
        lastAccessedAt: raw.lastAccessedAt || raw.updatedAt || createdAt,
        accessCount: Number.isInteger(raw.accessCount) ? raw.accessCount : 0,
        confirmCount: Number.isInteger(raw.confirmCount) ? raw.confirmCount : 1,
        version: Number.isInteger(raw.version) ? raw.version : 1,
        contradictsId: raw.contradictsId || null,
        consolidatedInto: raw.consolidatedInto || null,
        sourceIds: Array.isArray(raw.sourceIds) ? raw.sourceIds : [],
        revisions: Array.isArray(raw.revisions) ? raw.revisions : [],
    };
}

module.exports = {
    CATEGORIES,
    CONFIDENCE,
    STATUSES,
    EXPIRATION_POLICIES,
    containsSecret,
    sanitizeForPrompt,
    defaultExpirationPolicy,
    computeExpiresAt,
    normalizeCategory,
    normalizeConfidence,
    normalizeMemoryRecord,
};
