'use strict';

const cron = require('node-cron');
const { runEmailTriage, getEmailTriageConfig } = require('../email-triage');
const dbg = require('../logger');

class EmailWatcherTrigger {
    constructor() {
        this.cronJob = null;
        this.pollTimer = null;
        this.startupTimer = null;
        this.running = false;
        this.consecutiveErrors = 0;
        this.lastCheck = null;
        this.pollCount = 0;
    }

    async _tick(reason = 'poll') {
        if (this.running) {
            dbg.log('EMAIL', `[${reason}] Skipped — previous triage still running`);
            return;
        }
        this.running = true;
        this.pollCount++;
        const startedMs = Date.now();
        try {
            const res = await runEmailTriage();
            const ms = Date.now() - startedMs;
            this.consecutiveErrors = 0;
            this.lastCheck = {
                ts: new Date().toISOString(),
                reason,
                checked: res.checked || 0,
                newEmails: res.newEmails || 0,
                importantCount: res.importantCount || 0,
                ignoredCount: res.ignoredCount || 0,
                durationMs: ms,
                error: null,
            };
            if (res.newEmails > 0) {
                dbg.ok('EMAIL', `[${reason}] Triaged ${res.newEmails} new → ${res.importantCount} important, ${res.ignoredCount} ignored (${ms}ms)`);
            } else if (reason !== 'realtime' || this.pollCount % 3 === 1) {
                dbg.log('EMAIL', `[${reason}] Checked Gmail (${res.checked} unread, 0 new, ${ms}ms)`);
            }
        } catch (err) {
            const ms = Date.now() - startedMs;
            this.consecutiveErrors++;
            this.lastCheck = {
                ts: new Date().toISOString(),
                reason,
                checked: 0,
                newEmails: 0,
                importantCount: 0,
                ignoredCount: 0,
                durationMs: ms,
                error: err.message,
            };
            if (this.consecutiveErrors <= 5 || this.consecutiveErrors % 10 === 0) {
                dbg.err('EMAIL', `[${reason}] Error (#${this.consecutiveErrors}): ${err.message}`);
            }
        } finally {
            this.running = false;
        }
    }

    start(auto = {}) {
        this.stop();
        const emailCfg = getEmailTriageConfig();
        const notifCfg = auto.notifications || {};
        const notifSummary = [
            notifCfg.discordWebhookUrl ? 'Discord:ON' : 'Discord:OFF',
            (notifCfg.telegram?.botToken && notifCfg.telegram?.chatId) ? 'Telegram:ON' : 'Telegram:OFF',
        ].join(', ');

        if (!emailCfg.enabled) {
            dbg.log('EMAIL', 'Disabled in config.json');
            return;
        }

        this.pollCount = 0;
        this.startupTimer = setTimeout(() => {
            this.startupTimer = null;
            this._tick('startup-catchup');
        }, 3000);
        if (typeof this.startupTimer.unref === 'function') this.startupTimer.unref();

        if (emailCfg.realtime) {
            const intervalMs = Math.max(10, emailCfg.pollIntervalSec || 20) * 1000;
            this.pollTimer = setInterval(() => this._tick('realtime'), intervalMs);
            if (typeof this.pollTimer.unref === 'function') this.pollTimer.unref();
            dbg.ok('EMAIL', `Real-time watcher active (every ${intervalMs / 1000}s + startup catch-up · query="${emailCfg.query}" · ${notifSummary})`);
        } else if (emailCfg.cron && cron.validate(emailCfg.cron)) {
            this.cronJob = cron.schedule(emailCfg.cron, () => this._tick('cron'));
            dbg.ok('EMAIL', `Cron triage active (${emailCfg.cron} + startup catch-up · query="${emailCfg.query}" · ${notifSummary})`);
        } else {
            dbg.warn('EMAIL', `Enabled in config, but invalid cron "${emailCfg.cron}" and realtime=false`);
        }
    }

    stop() {
        if (this.cronJob) {
            try { this.cronJob.stop(); } catch { /* ignore */ }
            this.cronJob = null;
        }
        if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }
        if (this.startupTimer) {
            clearTimeout(this.startupTimer);
            this.startupTimer = null;
        }
    }

    getStatus() {
        return {
            active: Boolean(this.cronJob || this.pollTimer),
            mode: this.pollTimer ? 'realtime' : (this.cronJob ? 'cron' : 'off'),
            lastCheck: this.lastCheck,
            consecutiveErrors: this.consecutiveErrors,
        };
    }
}

module.exports = { EmailWatcherTrigger };
