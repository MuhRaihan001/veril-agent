'use strict';

/**
 * Memory Consolidation, Duplicate Merging & Expiration Maintenance.
 * - Consolidates recurring episodic experiences into reusable PROCEDURAL memories.
 * - Merges near-duplicate memories while preserving sourceIds provenance.
 * - Archives expired temporary/time-sensitive records without destroying history.
 * - Never auto-marks AI-consolidated summaries as VERIFIED.
 */
const crypto = require('crypto');
const { CATEGORIES, CONFIDENCE, STATUSES, normalizeMemoryRecord } = require('./schema');
const { tokenize, jaccardSimilarity } = require('./retrieval');

const DUPLICATE_SIMILARITY_THRESHOLD = 0.8;

/**
 * Run expiration & staleness maintenance without touching verified long-term preferences
 * or unresolved project memories.
 */
function runExpirationMaintenance(records, nowMs = Date.now()) {
    let expiredCount = 0;
    let staleCount = 0;
    const nowIso = new Date(nowMs).toISOString();

    for (const m of records) {
        if (m.status !== STATUSES.ACTIVE) continue;

        // Protect verified long-term preferences and project-scoped memories from auto-expiry
        if (m.expirationPolicy === 'long_term' || m.expirationPolicy === 'project_scoped') {
            continue;
        }

        if (m.expiresAt) {
            const expMs = new Date(m.expiresAt).getTime();
            if (Number.isFinite(expMs) && expMs <= nowMs) {
                m.confidence = CONFIDENCE.STALE;
                m.status = STATUSES.ARCHIVED;
                m.updatedAt = nowIso;
                m.revisions.push({
                    at: nowIso,
                    actor: 'maintenance',
                    reason: `Archived due to ${m.expirationPolicy} expiration policy`,
                });
                expiredCount++;
                staleCount++;
            }
        }
    }

    return { expiredCount, staleCount };
}

/**
 * Consolidate duplicate memories and distill recurring episodic patterns into procedural knowledge.
 * Returns { mergedCount, consolidatedCount, createdProceduralIds, archivedIds }.
 */
function consolidateMemories(records, { projectId = null } = {}) {
    const now = new Date().toISOString();
    const active = records.filter(m =>
        m.status === STATUSES.ACTIVE &&
        (!projectId || m.projectId === projectId || m.projectId === null)
    );

    let mergedCount = 0;
    const archivedIds = [];

    // 1. Deduplicate highly similar active memories within the same category + project scope
    const visited = new Set();
    for (let i = 0; i < active.length; i++) {
        const a = active[i];
        if (visited.has(a.id) || a.status !== STATUSES.ACTIVE) continue;
        const tokA = tokenize(a.content);

        for (let j = i + 1; j < active.length; j++) {
            const b = active[j];
            if (visited.has(b.id) || b.status !== STATUSES.ACTIVE) continue;
            if (a.category !== b.category || a.projectId !== b.projectId) continue;

            const sim = jaccardSimilarity(tokA, tokenize(b.content));
            if (sim >= DUPLICATE_SIMILARITY_THRESHOLD) {
                // Keep the higher-confidence or newer record as primary; archive the duplicate reversibly
                const keepA = (a.confidence === CONFIDENCE.VERIFIED && b.confidence !== CONFIDENCE.VERIFIED) ||
                    new Date(a.updatedAt).getTime() >= new Date(b.updatedAt).getTime();
                const primary = keepA ? a : b;
                const dup = keepA ? b : a;

                primary.tags = [...new Set([...(primary.tags || []), ...(dup.tags || [])])];
                primary.sourceIds = [...new Set([...(primary.sourceIds || []), dup.id])];
                primary.confirmCount = (primary.confirmCount || 1) + 1;
                primary.updatedAt = now;

                dup.status = STATUSES.ARCHIVED;
                dup.consolidatedInto = primary.id;
                dup.updatedAt = now;
                dup.revisions.push({
                    at: now,
                    actor: 'consolidation',
                    reason: `Merged duplicate into ${primary.id} (similarity ${sim.toFixed(2)})`,
                });

                visited.add(dup.id);
                archivedIds.push(dup.id);
                mergedCount++;
            }
        }
    }

    // 2. Pattern consolidation: >= 2 active EPISODIC records sharing a non-generic tag/key
    //    produce a reusable PROCEDURAL memory (always INFERRED, never auto-VERIFIED)
    const episodic = records.filter(m =>
        m.status === STATUSES.ACTIVE &&
        m.category === CATEGORIES.EPISODIC &&
        (!projectId || m.projectId === projectId)
    );

    const groups = new Map();
    for (const ep of episodic) {
        const groupKey = ep.key || (ep.tags && ep.tags.find(t => !['task', 'autonomous', 'auto'].includes(t)));
        if (!groupKey) continue;
        const gk = `${ep.projectId || 'global'}::${groupKey}`;
        if (!groups.has(gk)) groups.set(gk, { key: groupKey, projectId: ep.projectId, items: [] });
        groups.get(gk).items.push(ep);
    }

    const createdProceduralIds = [];
    for (const grp of groups.values()) {
        if (grp.items.length < 2) continue;

        // Avoid recreating if a procedural memory for this consolidated pattern already exists
        const existingProc = records.find(m =>
            m.status === STATUSES.ACTIVE &&
            m.category === CATEGORIES.PROCEDURAL &&
            m.key === `proc:${grp.key}` &&
            m.projectId === grp.projectId
        );
        if (existingProc) continue;

        const summary = `Recurring pattern (${grp.items.length} episodes for "${grp.key}"): ` +
            grp.items.slice(0, 3).map(x => x.content.slice(0, 120)).join(' | ');

        const proc = normalizeMemoryRecord({
            id: `mem_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            key: `proc:${grp.key}`,
            category: CATEGORIES.PROCEDURAL,
            content: summary,
            tags: [...new Set(['consolidated', grp.key, ...grp.items.flatMap(x => x.tags || [])])],
            source: 'consolidation',
            provenance: `consolidated:${grp.items.map(x => x.id).join(',')}`,
            confidence: CONFIDENCE.INFERRED, // Never auto-verified!
            projectId: grp.projectId,
            sourceIds: grp.items.map(x => x.id),
            expirationPolicy: 'long_term',
        });

        records.unshift(proc);
        createdProceduralIds.push(proc.id);

        // Archive consolidated episodic items reversibly
        for (const ep of grp.items) {
            ep.status = STATUSES.ARCHIVED;
            ep.consolidatedInto = proc.id;
            ep.updatedAt = now;
            archivedIds.push(ep.id);
        }
    }

    return {
        mergedCount,
        consolidatedCount: createdProceduralIds.length,
        createdProceduralIds,
        archivedIds,
    };
}

module.exports = {
    runExpirationMaintenance,
    consolidateMemories,
    DUPLICATE_SIMILARITY_THRESHOLD,
};
