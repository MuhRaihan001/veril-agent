'use strict';

const { loadConfig } = require('../agents/utils/config');
const { defaultRegistry } = require('../agents/tools/registry');
const { registerBuiltinTools } = require('../agents/tools/builtins');
const { mcpManager } = require('../mcp/manager');
const { taskQueue } = require('./task-queue');
const { notify } = require('./notifier');
const { telegramBot } = require('./telegram-bot');
const dbg = require('./logger');

const { CronManager } = require('./triggers/cron-manager');
const { ScheduledTaskRunner } = require('./triggers/scheduled-task-runner');
const { HeartbeatTrigger } = require('./triggers/heartbeat');
const { FilesystemWatcherTrigger } = require('./triggers/filesystem-watcher');
const { EmailWatcherTrigger } = require('./triggers/email-watcher');
const { MorningBriefingScheduler } = require('./triggers/morning-briefing-scheduler');

/**
 * Central orchestrator for Veril's autonomous background services.
 * Delegates scheduling, watchers, heartbeat, email triage, and morning briefing
 * to dedicated trigger modules under `src/autonomous/triggers/`.
 */
class AutonomousDaemon {
    constructor() {
        this.started = false;
        this.startedAt = null;
        this.mcpConnectPromise = null;

        this.cronManager = new CronManager();
        this.scheduledRunner = new ScheduledTaskRunner();
        this.heartbeat = new HeartbeatTrigger();
        this.fsWatcher = new FilesystemWatcherTrigger();
        this.emailWatcher = new EmailWatcherTrigger();
        this.morningBriefing = new MorningBriefingScheduler();
    }

    async start({ awaitMcp = false } = {}) {
        if (this.started) return this.getStatus();

        registerBuiltinTools(defaultRegistry);
        this.reloadTriggers();
        taskQueue.restoreOnStartup();
        this.started = true;
        this.startedAt = new Date().toISOString();

        // Connect MCP servers asynchronously in background so HTTP/Web UI boots in <1s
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

        this.cronManager.start(auto);
        this.scheduledRunner.start();
        this.heartbeat.start(auto);
        this.emailWatcher.start(auto);
        this.fsWatcher.start(auto);
        this.morningBriefing.start();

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
        this.cronManager.stop();
        this.scheduledRunner.stop();
        this.heartbeat.stop();
        this.emailWatcher.stop();
        this.fsWatcher.stop();
        this.morningBriefing.stop();
        telegramBot.stop();
    }

    async stop() {
        this._stopTriggers();
        taskQueue.interruptActiveOnShutdown();
        await mcpManager.disconnectAll();
        this.started = false;
    }

    getStatus() {
        const email = this.emailWatcher.getStatus();
        return {
            started: this.started,
            startedAt: this.startedAt,
            toolCount: defaultRegistry.list().length,
            mcpServers: mcpManager.getStatus(),
            schedules: this.cronManager.listSchedules(),
            heartbeatActive: this.heartbeat.isActive(),
            morningBriefingActive: this.morningBriefing.isActive(),
            telegramBotActive: Boolean(telegramBot.running),
            emailTriageActive: email.active,
            emailTriageMode: email.mode,
            lastEmailCheck: email.lastCheck,
            emailConsecutiveErrors: email.consecutiveErrors,
            debugLogFile: dbg.LOG_FILE,
            watchers: this.fsWatcher.listWatchers(),
            queue: taskQueue.stats(),
        };
    }
}

const daemon = new AutonomousDaemon();

module.exports = { AutonomousDaemon, daemon, notify };
