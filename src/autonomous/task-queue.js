const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { runAgentLoop } = require('../agents/loop');
const { notify, isNoOpMessage } = require('./notifier');

const DATA_DIR = path.join(__dirname, '../../data');
const TASKS_FILE = path.join(DATA_DIR, 'tasks.json');
const MAX_TASKS = 200;

function ensureStore() {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(TASKS_FILE)) fs.writeFileSync(TASKS_FILE, '[]', 'utf8');
}

class TaskQueue {
    constructor() {
        this.processing = false;
        this.tasks = this._load();
    }

    _load() {
        ensureStore();
        try {
            const parsed = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'));
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }

    _save() {
        ensureStore();
        fs.writeFileSync(TASKS_FILE, JSON.stringify(this.tasks.slice(0, MAX_TASKS), null, 2), 'utf8');
    }

    enqueue({ goal, source = 'manual', notifyOnComplete = false, maxSteps = undefined, metadata = {} }) {
        if (!goal || !String(goal).trim()) {
            throw new Error('Task goal is required.');
        }

        const task = {
            id: `tsk_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            goal: String(goal).trim(),
            source,
            notifyOnComplete: Boolean(notifyOnComplete),
            maxSteps,
            metadata,
            status: 'queued',
            createdAt: new Date().toISOString(),
            startedAt: null,
            finishedAt: null,
            durationMs: null,
            response: null,
            steps: 0,
            pendingApprovals: [],
            error: null,
        };

        this.tasks.unshift(task);
        this._save();
        this._drain();
        return task;
    }

    list(limit = 50) {
        return this.tasks.slice(0, limit);
    }

    get(id) {
        return this.tasks.find(t => t.id === id) || null;
    }

    stats() {
        const counts = { queued: 0, running: 0, completed: 0, failed: 0 };
        for (const t of this.tasks) {
            if (counts[t.status] !== undefined) counts[t.status]++;
        }
        return { total: this.tasks.length, processing: this.processing, ...counts };
    }

    async _drain() {
        if (this.processing) return;
        this.processing = true;

        try {
            while (true) {
                // Pick oldest queued task (FIFO)
                const next = [...this.tasks].reverse().find(t => t.status === 'queued');
                if (!next) break;

                next.status = 'running';
                next.startedAt = new Date().toISOString();
                this._save();

                try {
                    const result = await runAgentLoop({
                        goal: next.goal,
                        source: next.source,
                        autonomous: true,
                        maxSteps: next.maxSteps,
                    });

                    next.status = 'completed';
                    next.finishedAt = new Date().toISOString();
                    next.durationMs = result.durationMs;
                    next.response = result.response;
                    next.steps = result.steps;
                    next.pendingApprovals = result.pendingApprovals || [];
                    this._save();

                    if (next.notifyOnComplete && result.response && (!isNoOpMessage(result.response) || next.pendingApprovals.length > 0)) {
                        await notify({
                            title: `Task Completed (${next.source})`,
                            level: next.pendingApprovals.length ? 'warning' : 'success',
                            message: result.response.slice(0, 1200),
                            dedupeKey: `task:${next.source}`,
                        });
                    }
                } catch (err) {
                    next.status = 'failed';
                    next.finishedAt = new Date().toISOString();
                    next.error = err.message;
                    this._save();

                    await notify({
                        title: `Autonomous Task Failed (${next.source})`,
                        level: 'error',
                        message: `Goal: ${next.goal.slice(0, 200)}\nError: ${err.message}`,
                    });
                }
            }
        } finally {
            this.processing = false;
        }
    }
}

const taskQueue = new TaskQueue();

module.exports = { TaskQueue, taskQueue };
