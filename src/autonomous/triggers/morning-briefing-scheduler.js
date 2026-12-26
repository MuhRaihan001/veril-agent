'use strict';

const cron = require('node-cron');
const { runMorningBriefing, getMorningBriefingConfig } = require('../../projects/morning-briefing');
const dbg = require('../logger');

class MorningBriefingScheduler {
    constructor() {
        this.job = null;
    }

    start() {
        this.stop();
        const mbCfg = getMorningBriefingConfig();
        if (mbCfg.enabled && mbCfg.cron && cron.validate(mbCfg.cron)) {
            this.job = cron.schedule(mbCfg.cron, async () => {
                try {
                    await runMorningBriefing({ sinceHours: mbCfg.sinceHours, notifyChannels: mbCfg.notify });
                } catch (err) {
                    dbg.err('BRIEFING', `Morning briefing error: ${err.message}`);
                }
            });
            dbg.ok('BRIEFING', `Daily morning briefing active (${mbCfg.cron})`);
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

module.exports = { MorningBriefingScheduler };
