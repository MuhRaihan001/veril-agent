'use strict';

const { taskQueue } = require('../task-queue');
const scheduledStore = require('../scheduled-store');
const dbg = require('../logger');

class ScheduledTaskRunner {
    constructor({ pollIntervalMs = 15000 } = {}) {
        this.pollIntervalMs = pollIntervalMs;
        this.pollTimer = null;
    }

    _tick() {
        try {
            const due = scheduledStore.claimDueTasks(Date.now());
            for (const item of due) {
                dbg.ok('CRON', `Firing one-shot scheduled task ${item.id} (due ${item.runAt})`);
                const task = taskQueue.enqueue({
                    goal: item.goal,
                    source: `scheduled:${item.id}`,
                    priority: item.priority || 'NORMAL',
                    expectedOutputs: item.expectedOutputs || [],
                    notifyOnComplete: item.notifyOnComplete !== false,
                });
                scheduledStore.attachTaskId(item.id, task.id);
            }
        } catch (err) {
            dbg.err('CRON', `Scheduled-task poll error: ${err.message}`);
        }
    }

    start() {
        this.stop();
        setImmediate(() => this._tick());
        this.pollTimer = setInterval(() => this._tick(), this.pollIntervalMs);
        if (typeof this.pollTimer.unref === 'function') this.pollTimer.unref();

        const pendingOneShot = scheduledStore.listScheduledTasks().length;
        if (pendingOneShot > 0) {
            dbg.ok('CRON', `One-shot scheduler active (${pendingOneShot} pending task(s))`);
        }
    }

    stop() {
        if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }
    }
}

module.exports = { ScheduledTaskRunner };
