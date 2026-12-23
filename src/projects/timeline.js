'use strict';

/**
 * Persistent Project Timeline for Veril Project Intelligence.
 * - Records meaningful development events (distinguishing observed changes from verified outcomes).
 * - Deduplicates repeated rapid events.
 * - Imports historical Git commits from `.git/logs/HEAD` without duplicates.
 * - Supports filtering by projectId, event type, and date range.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DEFAULT_PROJECTS_DIR, atomicWriteJson } = require('./registry');

const DEFAULT_TIMELINE_FILE = path.join(DEFAULT_PROJECTS_DIR, 'timeline.json');
const MAX_EVENTS = 1000;
const DEDUPE_WINDOW_MS = 60 * 1000;

const EVENT_TYPES = Object.freeze({
    PROJECT_REGISTERED: 'PROJECT_REGISTERED',
    PROJECT_MOVED: 'PROJECT_MOVED',
    ANALYSIS_COMPLETED: 'ANALYSIS_COMPLETED',
    FILE_CREATED: 'FILE_CREATED',
    FILE_MODIFIED: 'FILE_MODIFIED',
    GIT_COMMIT: 'GIT_COMMIT',
    BRANCH_CHANGED: 'BRANCH_CHANGED',
    DEPENDENCY_UPDATED: 'DEPENDENCY_UPDATED',
    TEST_EXECUTED: 'TEST_EXECUTED',
    BUILD_COMPLETED: 'BUILD_COMPLETED',
    TASK_COMPLETED: 'TASK_COMPLETED',
    TASK_FAILED: 'TASK_FAILED',
    DOCS_UPDATED: 'DOCS_UPDATED',
    DECISION_RECORDED: 'DECISION_RECORDED',
});

class ProjectTimeline {
    constructor(filePath = DEFAULT_TIMELINE_FILE) {
        this.filePath = path.resolve(filePath);
        this.events = this._load();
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
        atomicWriteJson(this.filePath, this.events.slice(0, MAX_EVENTS));
    }

    record({
        projectId,
        type,
        description,
        files = [],
        gitRef = null,
        source = 'system',
        taskId = null,
        verified = false,
        timestamp = null,
        dedupeKey = null,
        meta = null,
    }) {
        if (!projectId) throw new Error('projectId is required for timeline event.');
        if (!type || !description) throw new Error('type and description are required.');

        const ts = timestamp || new Date().toISOString();
        const tsMs = new Date(ts).getTime();
        const key = dedupeKey || `${projectId}::${type}::${String(description).trim()}::${gitRef || (files || []).join(',')}`;

        // Deduplicate identical event within window (or exact gitRef match forever)
        const dup = this.events.find(e => {
            if (e.projectId !== projectId || e.type !== type) return false;
            if (gitRef && e.gitRef && e.gitRef === gitRef) return true;
            if (e.dedupeKey === key) {
                const age = Math.abs(tsMs - new Date(e.timestamp).getTime());
                return age <= DEDUPE_WINDOW_MS;
            }
            return false;
        });
        if (dup) {
            return { event: dup, deduplicated: true };
        }

        const event = {
            id: `evt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            projectId,
            type,
            timestamp: ts,
            description: String(description).trim().slice(0, 400),
            files: Array.isArray(files) ? files.slice(0, 30) : [],
            gitRef: gitRef || null,
            source,
            taskId: taskId || null,
            verified: Boolean(verified),
            dedupeKey: key,
            ...(meta ? { meta } : {}),
        };

        this.events.unshift(event);
        this.events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        if (this.events.length > MAX_EVENTS) {
            this.events = this.events.slice(0, MAX_EVENTS);
        }
        this._save();
        return { event, deduplicated: false };
    }

    /**
     * Sync recent Git commits/branch changes from `.git/logs/HEAD` without external processes.
     */
    syncGitHistory(projectId, workspacePath, maxEntries = 15) {
        const logPath = path.join(workspacePath, '.git', 'logs', 'HEAD');
        if (!fs.existsSync(logPath)) return 0;

        let added = 0;
        try {
            const lines = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
            const recent = lines.slice(-maxEntries);
            for (const line of recent) {
                const tab = line.indexOf('\t');
                if (tab === -1) continue;
                const left = line.slice(0, tab).trim().split(/\s+/);
                const msg = line.slice(tab + 1).trim();
                const hash = left[1];
                const epochSec = Number(left[left.length - 2]);
                const ts = Number.isFinite(epochSec) && epochSec > 0
                    ? new Date(epochSec * 1000).toISOString()
                    : new Date().toISOString();

                const isCheckout = /^checkout:/i.test(msg);
                const res = this.record({
                    projectId,
                    type: isCheckout ? EVENT_TYPES.BRANCH_CHANGED : EVENT_TYPES.GIT_COMMIT,
                    description: msg,
                    gitRef: hash,
                    source: 'git',
                    verified: true,
                    timestamp: ts,
                });
                if (!res.deduplicated) added++;
            }
        } catch { /* non-fatal */ }
        return added;
    }

    list({ projectId = null, type = null, since = null, until = null, limit = 50 } = {}) {
        let items = [...this.events];
        if (projectId) items = items.filter(e => e.projectId === projectId);
        if (type) {
            const t = String(type).toUpperCase();
            items = items.filter(e => e.type === t);
        }
        if (since) {
            const sMs = new Date(since).getTime();
            if (Number.isFinite(sMs)) items = items.filter(e => new Date(e.timestamp).getTime() >= sMs);
        }
        if (until) {
            const uMs = new Date(until).getTime();
            if (Number.isFinite(uMs)) items = items.filter(e => new Date(e.timestamp).getTime() <= uMs);
        }
        return items.slice(0, Math.min(Math.max(Number(limit) || 50, 1), 200));
    }

    summarizeRecent(projectId, { days = 7, limit = 10 } = {}) {
        const since = new Date(Date.now() - days * 86400 * 1000).toISOString();
        const recent = this.list({ projectId, since, limit });
        const byType = {};
        for (const e of recent) byType[e.type] = (byType[e.type] || 0) + 1;
        return {
            projectId,
            days,
            totalEvents: recent.length,
            byType,
            latestEvent: recent[0] || null,
            events: recent,
        };
    }
}

module.exports = {
    ProjectTimeline,
    EVENT_TYPES,
    DEFAULT_TIMELINE_FILE,
};
