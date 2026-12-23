const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const { loadConfig } = require('../agents/utils/config');
const { defaultRegistry } = require('../agents/tools/registry');
const { registerBuiltinTools } = require('../agents/tools/builtins');
const { mcpManager } = require('../mcp/manager');
const { taskQueue } = require('./task-queue');
const { notify } = require('./notifier');
const { runEmailTriage, getEmailTriageConfig } = require('./email-triage');
const { memoryEngine } = require('./memory');
const dbg = require('./logger');

const GOALS_FILE = path.join(__dirname, '../../skills/goals.md');

class AutonomousDaemon {
    constructor() {
        this.started = false;
        this.cronJobs = new Map();     // id -> { task, config }
        this.watchers = new Map();     // id -> { watcher, config }
        this.debounceTimers = new Map();
        this.heartbeatJob = null;
        this.memoryMaintenanceJob = null;
        this.emailTriageJob = null;
        this.emailPollTimer = null;
        this.emailTriageRunning = false;
        this.emailConsecutiveErrors = 0;
        this.startedAt = null;
    }

    async start() {
        if (this.started) return this.getStatus();

        registerBuiltinTools(defaultRegistry);

        const mcpResults = await mcpManager.connectAllFromConfig();
        const connected = mcpResults.filter(r => r.status === 'connected').length;
        if (mcpResults.length > 0) {
            dbg.ok('MCP', `Connected ${connected}/${mcpResults.length} MCP server(s)`);
        }

        this.reloadTriggers();
        taskQueue.restoreOnStartup();
        this.started = true;
        this.startedAt = new Date().toISOString();

        dbg.ok('DAEMON', `Autonomous daemon active · ${defaultRegistry.list().length} tools registered`);
        return this.getStatus();
    }

    reloadTriggers() {
        this._stopTriggers();
        const cfg = loadConfig();
        const auto = cfg.autonomous || {};

        if (auto.enabled === false) {
            console.log('[HAN:DAEMON] Autonomous triggers disabled in config.json.');
            return;
        }

        // 1. Scheduled Cron Jobs
        const schedules = Array.isArray(auto.schedules) ? auto.schedules : [];
        for (const job of schedules) {
            if (!job || job.enabled === false || !job.cron || !job.goal) continue;
            if (!cron.validate(job.cron)) {
                console.warn(`[HAN:CRON] Invalid cron expression for "${job.name || job.id}": ${job.cron}`);
                continue;
            }
            const id = job.id || job.name || `cron_${this.cronJobs.size + 1}`;
            const task = cron.schedule(job.cron, () => {
                taskQueue.enqueue({
                    goal: `${job.goal}\n\n(If nothing is important or there are no changes since last check, reply ONLY with "NO_CHANGES" so no notification is sent.)`,
                    source: `cron:${id}`,
                    notifyOnComplete: job.notifyOnComplete !== false,
                    maxSteps: job.maxSteps,
                });
            });
            this.cronJobs.set(id, { task, config: job });
        }

        // 2. Heartbeat (standing goals evaluator)
        if (auto.heartbeat?.enabled && auto.heartbeat?.cron && cron.validate(auto.heartbeat.cron)) {
            this.heartbeatJob = cron.schedule(auto.heartbeat.cron, () => {
                const goalsText = fs.existsSync(GOALS_FILE)
                    ? fs.readFileSync(GOALS_FILE, 'utf8').trim()
                    : '';
                if (!goalsText) return;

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
        }

        // 3. Autonomous Email Triage (Immediate Startup Catch-Up + Real-Time Watcher or Cron)
        const emailCfg = getEmailTriageConfig();
        if (emailCfg.enabled) {
            let pollCount = 0;
            const tickEmail = async (reason = 'poll') => {
                if (this.emailTriageRunning) return;
                this.emailTriageRunning = true;
                pollCount++;
                try {
                    const res = await runEmailTriage();
                    this.emailConsecutiveErrors = 0;
                    if (res.newEmails > 0) {
                        dbg.ok('EMAIL', `[${reason}] Triaged ${res.newEmails} new → ${res.importantCount} important, ${res.ignoredCount} ignored`);
                    } else if (reason === 'startup-catchup' || pollCount % 3 === 1) {
                        dbg.log('EMAIL', `[${reason}] Checked Gmail (${res.checked} unread, 0 new)`);
                    }
                } catch (err) {
                    this.emailConsecutiveErrors++;
                    if (this.emailConsecutiveErrors <= 3 || this.emailConsecutiveErrors % 10 === 0) {
                        dbg.err('EMAIL', `[${reason}] Error (#${this.emailConsecutiveErrors}): ${err.message}`);
                    }
                } finally {
                    this.emailTriageRunning = false;
                }
            };

            // Catch up immediately on startup for emails that arrived while HAN was offline
            setImmediate(() => tickEmail('startup-catchup'));

            if (emailCfg.realtime) {
                const intervalMs = Math.max(10, emailCfg.pollIntervalSec || 20) * 1000;
                this.emailPollTimer = setInterval(() => tickEmail('realtime'), intervalMs);
                dbg.ok('EMAIL', `Real-time watcher active (every ${intervalMs / 1000}s + startup catch-up)`);
            } else if (emailCfg.cron && cron.validate(emailCfg.cron)) {
                this.emailTriageJob = cron.schedule(emailCfg.cron, () => tickEmail('cron'));
                dbg.ok('EMAIL', `Cron triage active (${emailCfg.cron} + startup catch-up)`);
            }
        }

        // 4. File System Watchers
        const watchers = Array.isArray(auto.watchers) ? auto.watchers : [];
        for (const w of watchers) {
            if (!w || w.enabled === false || !w.path || !w.goalTemplate) continue;
            const target = path.resolve(w.path);
            if (!fs.existsSync(target)) {
                console.warn(`[HAN:WATCH] Path does not exist: ${target}`);
                continue;
            }
            const id = w.id || w.name || `watch_${this.watchers.size + 1}`;
            const debounceMs = Number(w.debounceMs) || 3000;
            try {
                const watcher = fs.watch(target, { recursive: Boolean(w.recursive) }, (eventType, filename) => {
                    const key = `${id}:${filename || ''}`;
                    clearTimeout(this.debounceTimers.get(key));
                    this.debounceTimers.set(key, setTimeout(() => {
                        this.debounceTimers.delete(key);
                        const goal = w.goalTemplate
                            .replace(/\{\{event\}\}/g, String(eventType))
                            .replace(/\{\{file\}\}/g, String(filename || ''))
                            .replace(/\{\{path\}\}/g, target);
                        taskQueue.enqueue({
                            goal,
                            source: `watcher:${id}`,
                            notifyOnComplete: Boolean(w.notifyOnComplete),
                        });
                    }, debounceMs));
                });
                this.watchers.set(id, { watcher, config: w });
            } catch (err) {
                console.warn(`[HAN:WATCH] Failed to watch ${target}: ${err.message}`);
            }
        }
        // 5. Scheduled Memory Intelligence Maintenance (non-intrusive: skips if task queue is busy)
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

    triggerWebhook(source, payload) {
        const cfg = loadConfig();
        const webhooks = cfg.autonomous?.webhooks || {};
        const hookCfg = webhooks[source];
        const summaryPayload = JSON.stringify(payload || {}).slice(0, 4000);

        const goal = hookCfg?.goalTemplate
            ? hookCfg.goalTemplate.replace(/\{\{payload\}\}/g, summaryPayload)
            : `Received webhook event from "${source}". Inspect the payload and take any appropriate autonomous action:\n\n${summaryPayload}`;

        return taskQueue.enqueue({
            goal,
            source: `webhook:${source}`,
            notifyOnComplete: hookCfg?.notifyOnComplete !== false,
            metadata: { webhookSource: source },
        });
    }

    _stopTriggers() {
        for (const { task } of this.cronJobs.values()) {
            try { task.stop(); } catch { /* ignore */ }
        }
        this.cronJobs.clear();

        if (this.heartbeatJob) {
            try { this.heartbeatJob.stop(); } catch { /* ignore */ }
            this.heartbeatJob = null;
        }

        if (this.memoryMaintenanceJob) {
            try { this.memoryMaintenanceJob.stop(); } catch { /* ignore */ }
            this.memoryMaintenanceJob = null;
        }

        if (this.emailTriageJob) {
            try { this.emailTriageJob.stop(); } catch { /* ignore */ }
            this.emailTriageJob = null;
        }
        if (this.emailPollTimer) {
            clearInterval(this.emailPollTimer);
            this.emailPollTimer = null;
        }

        for (const { watcher } of this.watchers.values()) {
            try { watcher.close(); } catch { /* ignore */ }
        }
        this.watchers.clear();

        for (const timer of this.debounceTimers.values()) {
            clearTimeout(timer);
        }
        this.debounceTimers.clear();
    }

    async stop() {
        this._stopTriggers();
        taskQueue.interruptActiveOnShutdown();
        await mcpManager.disconnectAll();
        this.started = false;
    }

    getStatus() {
        return {
            started: this.started,
            startedAt: this.startedAt,
            toolCount: defaultRegistry.list().length,
            mcpServers: mcpManager.getStatus(),
            schedules: Array.from(this.cronJobs.entries()).map(([id, j]) => ({
                id,
                cron: j.config.cron,
                goal: j.config.goal,
            })),
            heartbeatActive: Boolean(this.heartbeatJob),
            emailTriageActive: Boolean(this.emailTriageJob || this.emailPollTimer),
            emailTriageMode: this.emailPollTimer ? 'realtime' : (this.emailTriageJob ? 'cron' : 'off'),
            watchers: Array.from(this.watchers.entries()).map(([id, w]) => ({
                id,
                path: w.config.path,
            })),
            queue: taskQueue.stats(),
        };
    }
}

const daemon = new AutonomousDaemon();

module.exports = { AutonomousDaemon, daemon, notify };
