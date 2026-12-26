'use strict';

const cron = require('node-cron');
const { taskQueue } = require('../task-queue');
const { memoryEngine } = require('../memory');
const dbg = require('../logger');

class CronManager {
    constructor() {
        this.cronJobs = new Map(); // id -> { task, config }
        this.memoryMaintenanceJob = null;
    }

    start(auto = {}) {
        this.stop();

        // 1. Recurring user-defined cron schedules
        const schedules = Array.isArray(auto.schedules) ? auto.schedules : [];
        for (const job of schedules) {
            if (!job || job.enabled === false || !job.cron || !job.goal) continue;
            if (!cron.validate(job.cron)) {
                dbg.warn('CRON', `Invalid cron expression for "${job.name || job.id}": ${job.cron}`);
                continue;
            }
            const id = job.id || job.name || `cron_${this.cronJobs.size + 1}`;
            const task = cron.schedule(job.cron, () => {
                dbg.log('CRON', `Triggered scheduled job "${id}" (${job.cron})`);
                taskQueue.enqueue({
                    goal: `${job.goal}\n\n(If nothing is important or there are no changes since last check, reply ONLY with "NO_CHANGES" so no notification is sent.)`,
                    source: `cron:${id}`,
                    notifyOnComplete: job.notifyOnComplete !== false,
                    maxSteps: job.maxSteps,
                });
            });
            this.cronJobs.set(id, { task, config: job });
        }

        // 2. Scheduled Memory Intelligence Maintenance (non-intrusive: skips if task queue is busy)
        const memCron = auto.memoryMaintenance?.cron || '0 3 * * *';
        if (auto.memoryMaintenance?.enabled !== false && cron.validate(memCron)) {
            this.memoryMaintenanceJob = cron.schedule(memCron, () => {
                if (taskQueue.processing) return;
                try {
                    const res = memoryEngine.runMaintenance();
                    if (res.expiredCount || res.mergedCount || res.consolidatedCount) {
                        dbg.log('MEMORY', `Scheduled maintenance: expired=${res.expiredCount}, merged=${res.mergedCount}, consolidated=${res.consolidatedCount}`);
                    }
                } catch (err) {
                    dbg.err('MEMORY', `Maintenance error: ${err.message}`);
                }
            });
        }
    }

    stop() {
        for (const { task } of this.cronJobs.values()) {
            try { task.stop(); } catch { /* ignore */ }
        }
        this.cronJobs.clear();

        if (this.memoryMaintenanceJob) {
            try { this.memoryMaintenanceJob.stop(); } catch { /* ignore */ }
            this.memoryMaintenanceJob = null;
        }
    }

    listSchedules() {
        return Array.from(this.cronJobs.entries()).map(([id, j]) => ({
            id,
            cron: j.config.cron,
            goal: j.config.goal,
        }));
    }
}

module.exports = { CronManager };
