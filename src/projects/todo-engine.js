'use strict';

/**
 * TODO & Unfinished Work Intelligence for Veril Project Intelligence.
 * - Discovers TODO / FIXME / HACK comments across non-sensitive source files.
 * - Reconciles discovered items with persisted records without duplicates.
 * - NEVER marks a TODO COMPLETED merely because its comment disappeared from source;
 *   requires explicit evidence or user confirmation.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DEFAULT_PROJECTS_DIR, atomicWriteJson } = require('./registry');
const { isSensitiveFile } = require('./analyzer');

const DEFAULT_TODOS_FILE = path.join(DEFAULT_PROJECTS_DIR, 'todos.json');

const TODO_STATUSES = Object.freeze({
    OPEN: 'OPEN',
    IN_PROGRESS: 'IN_PROGRESS',
    BLOCKED: 'BLOCKED',
    COMPLETED: 'COMPLETED',
    DISMISSED: 'DISMISSED',
});

const SOURCE_EXTS = new Set([
    '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.go', '.rs',
    '.php', '.java', '.kt', '.cs', '.rb', '.dart', '.html', '.css', '.scss', '.sql', '.md',
]);

const COMMENT_TAG_RE = /(?:\/\/|#|\/\*|<!--|--)\s*(TODO|FIXME|HACK)(?:\(([^)]+)\))?\s*:?\s*(.+?)(?:\*\/|-->)?$/i;

function makeFingerprint(projectId, file, tag, description) {
    const norm = String(description || '').toLowerCase().replace(/\s+/g, ' ').trim();
    return crypto.createHash('sha1').update(`${projectId}::${file || ''}::${tag}::${norm}`).digest('hex').slice(0, 14);
}

class TodoIntelligence {
    constructor(filePath = DEFAULT_TODOS_FILE) {
        this.filePath = path.resolve(filePath);
        this.items = this._load();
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
        atomicWriteJson(this.filePath, this.items);
    }

    list(projectId, { status = null, limit = 100 } = {}) {
        let out = this.items.filter(i => i.projectId === projectId);
        if (status) {
            const st = String(status).toUpperCase();
            out = out.filter(i => i.status === st);
        }
        return out.slice(0, limit);
    }

    addManual({ projectId, description, file = null, line = null, priority = null, taskId = null }) {
        if (!projectId || !description) throw new Error('projectId and description are required.');
        const now = new Date().toISOString();
        const fp = makeFingerprint(projectId, file, 'MANUAL', description);
        const dup = this.items.find(i => i.fingerprint === fp && i.status !== TODO_STATUSES.DISMISSED);
        if (dup) return { item: dup, deduplicated: true };

        const item = {
            id: `todo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            projectId,
            tag: 'MANUAL',
            description: String(description).trim(),
            file,
            line,
            priority: priority || null,
            status: TODO_STATUSES.OPEN,
            source: 'user',
            taskId: taskId || null,
            missingFromSource: false,
            completionEvidence: null,
            fingerprint: fp,
            discoveredAt: now,
            updatedAt: now,
        };
        this.items.unshift(item);
        this._save();
        return { item, deduplicated: false };
    }

    /**
     * Scan indexed source files for TODO/FIXME/HACK comments and reconcile with existing records.
     */
    scanFiles(projectId, workspacePath, indexedFiles = []) {
        const discoveredFingerprints = new Set();
        let added = 0;
        let updated = 0;
        const now = new Date().toISOString();

        for (const f of indexedFiles) {
            const rel = typeof f === 'string' ? f : f.rel;
            if (!rel || isSensitiveFile(rel)) continue;
            const ext = path.extname(rel).toLowerCase();
            if (!SOURCE_EXTS.has(ext)) continue;

            const abs = path.join(workspacePath, rel);
            let content;
            try {
                const st = fs.statSync(abs);
                if (st.size > 256 * 1024) continue; // skip huge bundles
                content = fs.readFileSync(abs, 'utf8');
            } catch {
                continue;
            }

            const lines = content.split(/\r?\n/);
            for (let idx = 0; idx < lines.length; idx++) {
                const m = lines[idx].match(COMMENT_TAG_RE);
                if (!m) continue;
                const tag = m[1].toUpperCase();
                const desc = m[3].trim();
                if (desc.length < 3) continue;

                const fp = makeFingerprint(projectId, rel, tag, desc);
                discoveredFingerprints.add(fp);

                const existing = this.items.find(i => i.fingerprint === fp);
                if (existing) {
                    if (existing.line !== idx + 1 || existing.missingFromSource) {
                        existing.line = idx + 1;
                        existing.missingFromSource = false;
                        existing.updatedAt = now;
                        updated++;
                    }
                } else {
                    this.items.unshift({
                        id: `todo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
                        projectId,
                        tag,
                        description: desc.slice(0, 300),
                        file: rel,
                        line: idx + 1,
                        priority: tag === 'FIXME' ? 'HIGH' : null,
                        status: TODO_STATUSES.OPEN,
                        source: 'code-comment',
                        taskId: null,
                        missingFromSource: false,
                        completionEvidence: null,
                        fingerprint: fp,
                        discoveredAt: now,
                        updatedAt: now,
                    });
                    added++;
                }
            }
        }

        // Reconcile missing comments: NEVER auto-mark COMPLETED; only flag missingFromSource
        let disappeared = 0;
        for (const item of this.items) {
            if (item.projectId !== projectId || item.source !== 'code-comment') continue;
            if ([TODO_STATUSES.COMPLETED, TODO_STATUSES.DISMISSED].includes(item.status)) continue;
            if (!discoveredFingerprints.has(item.fingerprint)) {
                if (!item.missingFromSource) {
                    item.missingFromSource = true;
                    item.updatedAt = now;
                    disappeared++;
                }
            }
        }

        if (added > 0 || updated > 0 || disappeared > 0) this._save();
        return { added, updated, disappeared, totalOpen: this.list(projectId, { status: TODO_STATUSES.OPEN }).length };
    }

    updateStatus(id, status, { evidence = null, taskId = undefined } = {}) {
        const item = this.items.find(i => i.id === id);
        if (!item) throw new Error(`TODO item not found: ${id}`);
        const st = String(status || '').toUpperCase();
        if (!TODO_STATUSES[st]) throw new Error(`Invalid TODO status: ${status}`);

        if (st === TODO_STATUSES.COMPLETED && !evidence) {
            throw new Error('Marking a TODO as COMPLETED requires explicit verification evidence.');
        }

        item.status = st;
        if (evidence) item.completionEvidence = String(evidence).slice(0, 300);
        if (taskId !== undefined) item.taskId = taskId;
        item.updatedAt = new Date().toISOString();
        this._save();
        return item;
    }

    dismiss(id, reason = 'Dismissed by user') {
        return this.updateStatus(id, TODO_STATUSES.DISMISSED, { evidence: reason });
    }
}

module.exports = {
    TodoIntelligence,
    TODO_STATUSES,
    DEFAULT_TODOS_FILE,
};
