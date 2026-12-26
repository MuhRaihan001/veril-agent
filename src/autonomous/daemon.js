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
const scheduledStore = require('./scheduled-store');
const { runMorningBriefing, getMorningBriefingConfig } = require('../projects/morning-briefing');
const { telegramBot } = require('./telegram-bot');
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
        this.emailStartupTimer = null;
        this.scheduledPollTimer = null;
        this.morningBriefingJob = null;
        this.mcpConnectPromise = null;
        this.emailTriageRunning = false;
        this.emailConsecutiveErrors = 0;
        this.lastEmailCheck = null;
        this.startedAt = null;
    }

    async start({ awaitMcp = false } = {}) {
        if (this.started) return this.getStatus();

        registerBuiltinTools(defaultRegistry);
        this.reloadTriggers();
        taskQueue.restoreOnStartup();
        this.started = true;
        this.startedAt = new Date().toISOString();

        // Connect MCP servers asynchronously in the background so HTTP/Web UI boots immediately (<1s)
        // instead of blocking on slow `npx` spawns or remote HTTP/OAuth MCP handshakes.
        const connectMcp = async () => {
            const t0 = Date.now();
            try {
                const mcpResults = await mcpManager.connectAllFromConfig();
                const connected = mcpResults.filter(r => r.status === 'connected').length;
                if (mcpResults.length > 0) {
                    dbg.ok('MCP', `Connected ${connected}/${mcpResults.length} MCP server(s) in ${Date.now() - t0}ms`);
                }
                return mcpResults;
            } catch (err) {
                dbg.err('MCP', `Background MCP connect error: ${err.message}`);
                return [];
            }
        };

        this.mcpConnectPromise = connectMcp();
        if (awaitMcp) {
            await this.mcpConnectPromise;
        }

        dbg.ok('DAEMON', `Autonomous daemon active · ${defaultRegistry.list().length} tools registered (MCP connecting in background)`);
        return this.getStatus();
    }

    reloadTriggers() {
        this._stopTriggers();
        const cfg = loadConfig();
        const auto = cfg.autonomous || {};

        if (auto.enabled === false) {
            dbg.warn('DAEMON', 'Autonomous triggers disabled in config.json.');
            return;
        }

        // 1. Scheduled Cron Jobs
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

        // 1b. One-Shot Scheduled Tasks (created via chat `schedule_autonomous_task`)
        const tickScheduled = () => {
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
        };
        setImmediate(tickScheduled);
        this.scheduledPollTimer = setInterval(tickScheduled, 15000);
        const pendingOneShot = scheduledStore.listScheduledTasks().length;
        if (pendingOneShot > 0) {
            dbg.ok('CRON', `One-shot scheduler active (${pendingOneShot} pending task(s))`);
        }

        // 2. Heartbeat (standing goals evaluator)
        if (auto.heartbeat?.enabled && auto.heartbeat?.cron && cron.validate(auto.heartbeat.cron)) {
            this.heartbeatJob = cron.schedule(auto.heartbeat.cron, () => {
                const goalsText = fs.existsSync(GOALS_FILE)
                    ? fs.readFileSync(GOALS_FILE, 'utf8').trim()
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

        // 3. Autonomous Email Triage (Immediate Startup Catch-Up + Real-Time Watcher or Cron)
        const emailCfg = getEmailTriageConfig();
        const notifCfg = auto.notifications || {};
        const notifSummary = [
            notifCfg.discordWebhookUrl ? 'Discord:ON' : 'Discord:OFF',
            (notifCfg.telegram?.botToken && notifCfg.telegram?.chatId) ? 'Telegram:ON' : 'Telegram:OFF',
        ].join(', ');

        if (emailCfg.enabled) {
            let pollCount = 0;
            const tickEmail = async (reason = 'poll') => {
                if (this.emailTriageRunning) {
                    dbg.log('EMAIL', `[${reason}] Skipped — previous triage still running`);
                    return;
                }
                this.emailTriageRunning = true;
                pollCount++;
                const startedMs = Date.now();
                try {
                    const res = await runEmailTriage();
                    const ms = Date.now() - startedMs;
                    this.emailConsecutiveErrors = 0;
                    this.lastEmailCheck = {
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
                    } else if (reason !== 'realtime' || pollCount % 3 === 1) {
                        dbg.log('EMAIL', `[${reason}] Checked Gmail (${res.checked} unread, 0 new, ${ms}ms)`);
                    }
                } catch (err) {
                    const ms = Date.now() - startedMs;
                    this.emailConsecutiveErrors++;
                    this.lastEmailCheck = {
                        ts: new Date().toISOString(),
                        reason,
                        checked: 0,
                        newEmails: 0,
                        importantCount: 0,
                        ignoredCount: 0,
                        durationMs: ms,
                        error: err.message,
                    };
                    if (this.emailConsecutiveErrors <= 5 || this.emailConsecutiveErrors % 10 === 0) {
                        dbg.err('EMAIL', `[${reason}] Error (#${this.emailConsecutiveErrors}): ${err.message}`);
                    }
                } finally {
                    this.emailTriageRunning = false;
                }
            };

            // Catch up shortly after startup (delayed 3s so it doesn't compete with initial boot)
            this.emailStartupTimer = setTimeout(() => {
                this.emailStartupTimer = null;
                tickEmail('startup-catchup');
            }, 3000);
            if (typeof this.emailStartupTimer.unref === 'function') this.emailStartupTimer.unref();

            if (emailCfg.realtime) {
                const intervalMs = Math.max(10, emailCfg.pollIntervalSec || 20) * 1000;
                this.emailPollTimer = setInterval(() => tickEmail('realtime'), intervalMs);
                dbg.ok('EMAIL', `Real-time watcher active (every ${intervalMs / 1000}s + startup catch-up · query="${emailCfg.query}" · ${notifSummary})`);
            } else if (emailCfg.cron && cron.validate(emailCfg.cron)) {
                this.emailTriageJob = cron.schedule(emailCfg.cron, () => tickEmail('cron'));
                dbg.ok('EMAIL', `Cron triage active (${emailCfg.cron} + startup catch-up · query="${emailCfg.query}" · ${notifSummary})`);
            } else {
                dbg.warn('EMAIL', `Enabled in config, but invalid cron "${emailCfg.cron}" and realtime=false`);
            }
        } else {
            dbg.log('EMAIL', 'Disabled in config.json');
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

        // 6. Scheduled Daily Morning Briefing per Project
        const mbCfg = getMorningBriefingConfig();
        if (mbCfg.enabled && mbCfg.cron && cron.validate(mbCfg.cron)) {
            this.morningBriefingJob = cron.schedule(mbCfg.cron, async () => {
                try {
                    await runMorningBriefing({ sinceHours: mbCfg.sinceHours, notifyChannels: mbCfg.notify });
                } catch (err) {
                    dbg.err('BRIEFING', `Morning briefing error: ${err.message}`);
                }
            });
            dbg.ok('BRIEFING', `Daily morning briefing active (${mbCfg.cron})`);
        }

        // 7. Interactive Telegram Bot (Two-Way Chat + Inline Approval Buttons)
        telegramBot.start().catch(err => {
            dbg.err('TELEGRAM', `Failed to start Telegram bot: ${err.message}`);
        });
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
        if (this.emailStartupTimer) {
            clearTimeout(this.emailStartupTimer);
            this.emailStartupTimer = null;
        }
        if (this.scheduledPollTimer) {
            clearInterval(this.scheduledPollTimer);
            this.scheduledPollTimer = null;
        }
        if (this.morningBriefingJob) {
            try { this.morningBriefingJob.stop(); } catch { /* ignore */ }
            this.morningBriefingJob = null;
        }
        telegramBot.stop();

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
            morningBriefingActive: Boolean(this.morningBriefingJob),
            telegramBotActive: Boolean(telegramBot.running),
            emailTriageActive: Boolean(this.emailTriageJob || this.emailPollTimer),
            emailTriageMode: this.emailPollTimer ? 'realtime' : (this.emailTriageJob ? 'cron' : 'off'),
            lastEmailCheck: this.lastEmailCheck,
            emailConsecutiveErrors: this.emailConsecutiveErrors,
            debugLogFile: dbg.LOG_FILE,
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
