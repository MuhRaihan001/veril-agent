'use strict';

/**
 * Durable Task Persistence & Checkpointing Store for Veril Autonomous.
 * - Atomic file writes (temp file + rename) to survive sudden crashes.
 * - Backward-compatible normalization of legacy `data/tasks.json` records.
 * - Integrity-hashed checkpoints (SHA-256) for safe restart recovery.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { STATES, ACTIVE_STATES, fromLegacyStatus, toLegacyStatus, transitionTask } = require('./state-machine');

const DEFAULT_DATA_DIR = path.join(__dirname, '../../../data');
const DEFAULT_TASKS_FILE = path.join(DEFAULT_DATA_DIR, 'tasks.json');
const MAX_TASKS = 200;
const MAX_CHECKPOINTS_PER_TASK = 25;

function computeChecksum(payload) {
    const stable = JSON.stringify(payload);
    return crypto.createHash('sha256').update(stable).digest('hex').slice(0, 16);
}

function normalizeDescription(goal) {
    return String(goal || '').replace(/\s+/g, ' ').trim();
}

function normalizeTaskRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const now = new Date().toISOString();
    const state = raw.state && STATES[raw.state] ? raw.state : fromLegacyStatus(raw.status);
    const goal = String(raw.goal || '').trim();

    return {
        id: raw.id || `tsk_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        goal,
        description: raw.description || normalizeDescription(goal),
        state,
        status: toLegacyStatus(state),
        version: Number.isInteger(raw.version) ? raw.version : 1,
        priority: ['LOW', 'NORMAL', 'HIGH', 'URGENT'].includes(String(raw.priority || '').toUpperCase())
            ? String(raw.priority).toUpperCase()
            : 'NORMAL',
        userPriorityExplicit: Boolean(raw.userPriorityExplicit),
        deadline: raw.deadline || null,
        paused: Boolean(raw.paused),
        source: raw.source || 'manual',
        projectId: raw.projectId || null,
        workspacePath: raw.workspacePath || null,
        notifyOnComplete: Boolean(raw.notifyOnComplete),
        maxSteps: raw.maxSteps,
        metadata: raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : {},
        createdAt: raw.createdAt || now,
        updatedAt: raw.updatedAt || raw.finishedAt || raw.createdAt || now,
        startedAt: raw.startedAt || null,
        finishedAt: raw.finishedAt || null,
        durationMs: raw.durationMs ?? null,
        currentStage: raw.currentStage || state.toLowerCase(),
        stateReason: raw.stateReason || raw.error || null,
        complexity: raw.complexity || 'medium',
        plan: raw.plan || null,
        subtasks: Array.isArray(raw.subtasks) ? raw.subtasks : [],
        expectedOutputs: Array.isArray(raw.expectedOutputs) ? raw.expectedOutputs : [],
        retryCount: Number.isInteger(raw.retryCount) ? raw.retryCount : 0,
        retryPolicy: {
            maxRetries: Number.isInteger(raw.retryPolicy?.maxRetries) ? raw.retryPolicy.maxRetries : 3,
            baseDelayMs: Number.isInteger(raw.retryPolicy?.baseDelayMs) ? raw.retryPolicy.baseDelayMs : 1500,
            maxDelayMs: Number.isInteger(raw.retryPolicy?.maxDelayMs) ? raw.retryPolicy.maxDelayMs : 30000,
        },
        nextRetryAt: raw.nextRetryAt || null,
        lastError: raw.lastError || (raw.error ? { message: String(raw.error), category: 'UNRECOVERABLE', at: raw.finishedAt || now } : null),
        error: raw.error || null,
        checkpoint: raw.checkpoint || null,
        checkpoints: Array.isArray(raw.checkpoints) ? raw.checkpoints : [],
        approvalStatus: raw.approvalStatus || (Array.isArray(raw.pendingApprovals) && raw.pendingApprovals.length ? 'pending' : 'none'),
        pendingApprovals: Array.isArray(raw.pendingApprovals) ? raw.pendingApprovals : [],
        verification: raw.verification || null,
        response: raw.response ?? null,
        steps: Number.isInteger(raw.steps) ? raw.steps : 0,
        toolRuns: Array.isArray(raw.toolRuns) ? raw.toolRuns : [],
        history: Array.isArray(raw.history) && raw.history.length
            ? raw.history
            : [{ from: null, to: state, at: raw.createdAt || now, actor: 'system', stage: state.toLowerCase(), reason: 'Initialized' }],
    };
}

function createCheckpoint(task, {
    stage,
    completedSubtaskIds = null,
    currentSubtaskId = null,
    context = {},
    retrySafety = 'SAFE_READ',
    note = '',
} = {}) {
    const completed = Array.isArray(completedSubtaskIds)
        ? completedSubtaskIds
        : (task.subtasks || []).filter(s => s.status === 'COMPLETED').map(s => s.id);

    const body = {
        id: `chk_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        taskId: task.id,
        taskVersion: task.version || 0,
        stage: stage || task.currentStage || task.state.toLowerCase(),
        state: task.state,
        at: new Date().toISOString(),
        completedSubtaskIds: completed,
        currentSubtaskId,
        retrySafety,
        note: String(note || '').slice(0, 300),
        context: context && typeof context === 'object' ? context : {},
    };

    const checkpoint = {
        ...body,
        checksum: computeChecksum(body),
    };

    task.checkpoint = checkpoint;
    if (!Array.isArray(task.checkpoints)) task.checkpoints = [];
    task.checkpoints.push(checkpoint);
    if (task.checkpoints.length > MAX_CHECKPOINTS_PER_TASK) {
        task.checkpoints = task.checkpoints.slice(-MAX_CHECKPOINTS_PER_TASK);
    }
    task.updatedAt = checkpoint.at;
    return checkpoint;
}

function validateCheckpoint(checkpoint) {
    if (!checkpoint || typeof checkpoint !== 'object') {
        return { valid: false, reason: 'Checkpoint is missing' };
    }
    if (!checkpoint.id || !checkpoint.taskId || !checkpoint.checksum) {
        return { valid: false, reason: 'Checkpoint missing required fields (id, taskId, checksum)' };
    }
    const { checksum, ...body } = checkpoint;
    const expected = computeChecksum(body);
    if (checksum !== expected) {
        return { valid: false, reason: `Checkpoint checksum mismatch (expected ${expected}, got ${checksum})` };
    }
    return { valid: true };
}

class TaskStore {
    constructor(filePath = DEFAULT_TASKS_FILE) {
        this.filePath = path.resolve(filePath);
        this.dir = path.dirname(this.filePath);
    }

    _ensureDir() {
        if (!fs.existsSync(this.dir)) {
            fs.mkdirSync(this.dir, { recursive: true });
        }
    }

    load() {
        this._ensureDir();
        if (!fs.existsSync(this.filePath)) {
            this.save([]);
            return [];
        }
        try {
            const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            if (!Array.isArray(raw)) return [];
            return raw.map(normalizeTaskRecord).filter(Boolean);
        } catch {
            return [];
        }
    }

    save(tasks) {
        this._ensureDir();
        const trimmed = (Array.isArray(tasks) ? tasks : []).slice(0, MAX_TASKS);
        const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(trimmed, null, 2), 'utf8');
        try {
            fs.renameSync(tmpPath, this.filePath);
        } catch {
            // Windows fallback if rename races with antivirus/open handle
            fs.writeFileSync(this.filePath, JSON.stringify(trimmed, null, 2), 'utf8');
            try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
        }
    }

    /**
     * On daemon startup, any task left in an active in-memory state (PLANNING, RUNNING,
     * VERIFYING, RECOVERING) was interrupted by a crash/restart. Transition it cleanly
     * to INTERRUPTED while preserving valid checkpoints and WAITING_APPROVAL tasks.
     */
    restoreOnStartup(tasks) {
        const interrupted = [];
        for (const task of tasks) {
            if (ACTIVE_STATES.has(task.state)) {
                const chkValid = task.checkpoint ? validateCheckpoint(task.checkpoint) : { valid: false, reason: 'No checkpoint' };
                transitionTask(task, STATES.INTERRUPTED, {
                    reason: 'Daemon restarted while task was active',
                    actor: 'daemon-startup',
                    meta: { checkpointValid: chkValid.valid },
                });
                interrupted.push(task);
            }
        }
        if (interrupted.length > 0) {
            this.save(tasks);
        }
        return interrupted;
    }
}

module.exports = {
    TaskStore,
    DEFAULT_TASKS_FILE,
    normalizeTaskRecord,
    createCheckpoint,
    validateCheckpoint,
    computeChecksum,
};
