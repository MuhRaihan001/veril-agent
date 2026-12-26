'use strict';

const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const { taskQueue } = require('../task-queue');
const dbg = require('../logger');

const DEFAULT_GOALS_FILE = path.join(__dirname, '../../../skills/goals.md');

class HeartbeatTrigger {
    constructor({ goalsFile = DEFAULT_GOALS_FILE } = {}) {
        this.goalsFile = goalsFile;
        this.job = null;
    }

    start(auto = {}) {
        this.stop();
        if (auto.heartbeat?.enabled && auto.heartbeat?.cron && cron.validate(auto.heartbeat.cron)) {
            this.job = cron.schedule(auto.heartbeat.cron, () => {
                const goalsText = fs.existsSync(this.goalsFile)
                    ? fs.readFileSync(this.goalsFile, 'utf8').trim()
                    : '';
                if (!goalsText) {
                    dbg.log('HEARTBEAT', 'Skipped — skills/goals.md is empty');
                    return;
                }
                dbg.log('HEARTBEAT', `Triggered standing goals check (${auto.heartbeat.cron})`);
                taskQueue.enqueue({
                    goal: [
                        'Heartbeat check: review your standing goals below and check whether any action is needed right now.',
                        'If nothing requires action, reply briefly with "HEARTBEAT_OK" and do not send notifications.',
                        '',
                        goalsText,
                    ].join('\n'),
                    source: 'heartbeat',
                    notifyOnComplete: false,
                    maxSteps: auto.heartbeat.maxSteps || 6,
                });
            });
            dbg.ok('HEARTBEAT', `Active (${auto.heartbeat.cron})`);
        } else {
            dbg.log('HEARTBEAT', 'Disabled in config.json');
        }
    }

    stop() {
        if (this.job) {
            try { this.job.stop(); } catch { /* ignore */ }
            this.job = null;
        }
    }

    isActive() {
        return Boolean(this.job);
    }
}

module.exports = { HeartbeatTrigger };
