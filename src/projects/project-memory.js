'use strict';

/**
 * Project-Specific Memory & Decision Log for Veril Project Intelligence.
 * - Strictly scoped per `projectId` (separate from general user `data/memory.json`).
 * - Categories: FACT, DECISION, KNOWN_ISSUE, PROGRESS, PREFERENCE.
 * - Distinguishes `confirmed` facts from `inferred` AI assumptions.
 * - Scrubs secrets, detects duplicates & contradictions, supports correction/outdated marking.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DEFAULT_PROJECTS_DIR, atomicWriteJson } = require('./registry');

const DEFAULT_PROJECT_MEMORY_FILE = path.join(DEFAULT_PROJECTS_DIR, 'memory.json');
const MAX_MEMORIES = 1000;

const MEMORY_CATEGORIES = Object.freeze({
    FACT: 'FACT',
    DECISION: 'DECISION',
    KNOWN_ISSUE: 'KNOWN_ISSUE',
    PROGRESS: 'PROGRESS',
    PREFERENCE: 'PREFERENCE',
});

const SECRET_PATTERNS = [
    /\bsk-[a-zA-Z0-9_-]{16,}\b/,
    /\bghp_[a-zA-Z0-9]{20,}\b/,
    /\bAIza[0-9A-Za-z_-]{20,}\b/,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /\bBearer\s+[A-Za-z0-9._-]{20,}\b/i,
    /\b(?:api[_-]?key|secret|password|token)\s*[:=]\s*['"]?[A-Za-z0-9._-]{16,}/i,
];

function containsSecret(text) {
    return SECRET_PATTERNS.some(re => re.test(String(text || '')));
}

function normalizeTopic(str) {
    return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

class ProjectMemoryStore {
    constructor(filePath = DEFAULT_PROJECT_MEMORY_FILE) {
        this.filePath = path.resolve(filePath);
        this.entries = this._load();
    }

    _load() {
        if (!fs.existsSync(this.filePath)) return [];
        try {
            const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }

    _save() {
        atomicWriteJson(this.filePath, this.entries.slice(0, MAX_MEMORIES));
    }

    add({
        projectId,
        category = MEMORY_CATEGORIES.FACT,
        topic = '',
        content,
        reasoning = '',
        alternatives = [],
        relatedFiles = [],
        source = 'user',
        confidence = 'confirmed', // 'confirmed' | 'inferred'
        status = 'active',        // 'active' | 'superseded' | 'outdated' | 'resolved'
        expiresAt = null,
    }) {
        if (!projectId) throw new Error('projectId is required.');
        if (!content || !String(content).trim()) throw new Error('Memory content is required.');

        const cat = String(category || 'FACT').toUpperCase();
        if (!MEMORY_CATEGORIES[cat]) {
            throw new Error(`Invalid memory category "${category}". Allowed: ${Object.keys(MEMORY_CATEGORIES).join(', ')}`);
        }

        const cleanContent = String(content).trim();
        if (containsSecret(cleanContent) || containsSecret(reasoning)) {
            throw new Error('Refusing to store potential secret/credential in project memory.');
        }

        // Never silently promote AI inference to confirmed
        const safeConfidence = source === 'ai-inference' ? 'inferred' : (confidence === 'inferred' ? 'inferred' : 'confirmed');
        const cleanTopic = String(topic || '').trim();
        const normTopic = normalizeTopic(cleanTopic);
        const now = new Date().toISOString();

        // 1. Exact duplicate check within same project + category
        const exactDup = this.entries.find(e =>
            e.projectId === projectId &&
            e.category === cat &&
            e.status === 'active' &&
            normalizeTopic(e.content) === normalizeTopic(cleanContent)
        );
        if (exactDup) {
            return { entry: exactDup, deduplicated: true, contradiction: null };
        }

        // 2. Contradiction detection: same project + category + topic, different content
        let contradiction = null;
        if (normTopic) {
            const existingSameTopic = this.entries.find(e =>
                e.projectId === projectId &&
                e.category === cat &&
                e.status === 'active' &&
                normalizeTopic(e.topic) === normTopic &&
                normalizeTopic(e.content) !== normalizeTopic(cleanContent)
            );
            if (existingSameTopic) {
                contradiction = existingSameTopic.id;
                // Confirmed user update supersedes older entry; AI inference flags contradiction without overwriting confirmed fact!
                if (safeConfidence === 'confirmed') {
                    existingSameTopic.status = 'superseded';
                    existingSameTopic.updatedAt = now;
                }
            }
        }

        const entry = {
            id: `pmem_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            projectId,
            category: cat,
            topic: cleanTopic || null,
            content: cleanContent,
            reasoning: String(reasoning || '').trim() || null,
            alternatives: Array.isArray(alternatives) ? alternatives.filter(Boolean) : [],
            relatedFiles: Array.isArray(relatedFiles) ? relatedFiles.filter(Boolean) : [],
            source,
            confidence: safeConfidence,
            status: ['active', 'superseded', 'outdated', 'resolved'].includes(status) ? status : 'active',
            contradictsId: contradiction,
            expiresAt: expiresAt || null,
            createdAt: now,
            updatedAt: now,
        };

        this.entries.unshift(entry);
        this._save();
        return { entry, deduplicated: false, contradiction };
    }

    update(id, patch = {}) {
        const entry = this.entries.find(e => e.id === id);
        if (!entry) throw new Error(`Project memory not found: ${id}`);
        if (typeof patch.content === 'string' && patch.content.trim()) {
            if (containsSecret(patch.content)) throw new Error('Refusing to store potential secret in project memory.');
            entry.content = patch.content.trim();
        }
        if (typeof patch.reasoning === 'string') entry.reasoning = patch.reasoning.trim() || null;
        if (typeof patch.topic === 'string') entry.topic = patch.topic.trim() || null;
        if (['active', 'superseded', 'outdated', 'resolved'].includes(patch.status)) entry.status = patch.status;
        if (['confirmed', 'inferred'].includes(patch.confidence)) entry.confidence = patch.confidence;
        if (Array.isArray(patch.relatedFiles)) entry.relatedFiles = patch.relatedFiles;
        entry.updatedAt = new Date().toISOString();
        this._save();
        return entry;
    }

    remove(id) {
        const before = this.entries.length;
        this.entries = this.entries.filter(e => e.id !== id);
        if (this.entries.length === before) return false;
        this._save();
        return true;
    }

    /**
     * Mark expired entries or entries referencing deleted files as outdated.
     */
    flagOutdated(projectId, existingFilesSet = null) {
        const nowMs = Date.now();
        let flagged = 0;
        for (const e of this.entries) {
            if (e.projectId !== projectId || e.status !== 'active') continue;
            if (e.expiresAt && new Date(e.expiresAt).getTime() <= nowMs) {
                e.status = 'outdated';
                e.updatedAt = new Date().toISOString();
                flagged++;
                continue;
            }
            if (existingFilesSet && Array.isArray(e.relatedFiles) && e.relatedFiles.length > 0) {
                const allMissing = e.relatedFiles.every(f => !existingFilesSet.has(f));
                if (allMissing) {
                    e.status = 'outdated';
                    e.updatedAt = new Date().toISOString();
                    flagged++;
                }
            }
        }
        if (flagged > 0) this._save();
        return flagged;
    }

    list(projectId, { category = null, includeInactive = false, limit = 50 } = {}) {
        let items = this.entries.filter(e => e.projectId === projectId);
        if (category) {
            const c = String(category).toUpperCase();
            items = items.filter(e => e.category === c);
        }
        if (!includeInactive) {
            items = items.filter(e => e.status === 'active');
        }
        return items.slice(0, limit);
    }

    recall(projectId, query = '', { category = null, limit = 10, includeInactive = false } = {}) {
        const base = this.list(projectId, { category, includeInactive, limit: 200 });
        const q = String(query || '').trim().toLowerCase();
        if (!q) return base.slice(0, limit);

        const terms = q.split(/\s+/).filter(Boolean);
        return base
            .map(e => {
                const hay = `${e.topic || ''} ${e.content} ${e.reasoning || ''} ${(e.relatedFiles || []).join(' ')}`.toLowerCase();
                let score = e.confidence === 'confirmed' ? 0.5 : 0;
                for (const t of terms) {
                    if (hay.includes(t)) score += 1;
                    if (e.topic && e.topic.toLowerCase().includes(t)) score += 2;
                }
                return { item: e, score };
            })
            .filter(x => x.score >= 1)
            .sort((a, b) => b.score - a.score)
            .slice(0, limit)
            .map(x => x.item);
    }
}

module.exports = {
    ProjectMemoryStore,
    MEMORY_CATEGORIES,
    DEFAULT_PROJECT_MEMORY_FILE,
    containsSecret,
};
