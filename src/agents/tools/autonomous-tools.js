'use strict';

/**
 * Chat-accessible Autonomous Task & Scheduling Tools for Veril Agent.
 * Lets users enqueue background tasks or schedule future one-shot / recurring cron tasks
 * directly via natural chat in both Web UI and CLI.
 */
const cron = require('node-cron');
const { loadConfig, saveConfig } = require('../utils/config');
const { taskQueue } = require('../../autonomous/task-queue');
const scheduledStore = require('../../autonomous/scheduled-store');

function reloadDaemonSafe() {
    try {
        const { daemon } = require('../../autonomous/daemon');
        if (daemon && daemon.started) {
            daemon.reloadTriggers();
            return true;
        }
    } catch { /* daemon not running in pure CLI process */ }
    return false;
}

function registerAutonomousTools(registry) {
    registry.register({
        name: 'enqueue_autonomous_task',
        description: 'Enqueue a background autonomous task right now into Veril\'s Autonomous Task Queue. Use when the user asks you to run a multi-step job in the background and optionally generate output files or send a notification when finished.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                goal: { type: 'string', description: 'Clear description of the autonomous goal to execute' },
                priority: { type: 'string', enum: ['LOW', 'NORMAL', 'HIGH', 'URGENT'], description: 'Task priority (default NORMAL)' },
                expectedOutputs: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Optional list of expected output files (e.g. ["laporan.md"])',
                },
                notifyOnComplete: { type: 'boolean', description: 'Send notification when task completes (default true)' },
            },
            required: ['goal'],
        },
        handler: async ({ goal, priority = 'NORMAL', expectedOutputs = [], notifyOnComplete = true } = {}) => {
            if (!goal || !String(goal).trim()) throw new Error('goal is required.');
            const fullGoal = `Working directory: ${process.cwd()}\n${String(goal).trim()}`;
            const task = taskQueue.enqueue({
                goal: fullGoal,
                source: 'chat',
                priority: String(priority || 'NORMAL').toUpperCase(),
                expectedOutputs: Array.isArray(expectedOutputs) ? expectedOutputs : [],
                notifyOnComplete: notifyOnComplete !== false,
            });
            return {
                ok: true,
                queued: true,
                taskId: task.id,
                state: task.state,
                priority: task.priority,
                expectedOutputs: task.expectedOutputs || [],
            };
        },
    });

    registry.register({
        name: 'schedule_autonomous_task',
        description: 'Schedule an autonomous task to run automatically in the future — either ONCE at a specific time (`runAt` ISO timestamp or `delayMinutes`) OR RECURRING via a 5-field `cron` expression (e.g. "0 8 * * *"). Use whenever the user says things like "nanti jam 20:00 jalanin ini ya, laporannya .md", "30 menit lagi cek ini", or "setiap pagi jam 8 buat ringkasan".',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                goal: { type: 'string', description: 'Full autonomous goal to execute when triggered (include exact output file name e.g. laporan.md if requested)' },
                runAt: { type: 'string', description: 'For one-shot tasks: ISO 8601 date-time string with timezone offset (e.g. "2026-12-24T20:00:00+08:00")' },
                delayMinutes: { type: 'number', description: 'For one-shot tasks: alternative to runAt — number of minutes from now (e.g. 15, 30, 60)' },
                cron: { type: 'string', description: 'For recurring tasks: 5-field cron expression (e.g. "0 8 * * *" for daily 08:00, "*/30 * * * *" for every 30 min)' },
                name: { type: 'string', description: 'Optional short label/ID for recurring cron schedule' },
                priority: { type: 'string', enum: ['LOW', 'NORMAL', 'HIGH', 'URGENT'], description: 'Task priority (default NORMAL)' },
                expectedOutputs: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Optional expected output files (e.g. ["laporan.md"])',
                },
                notifyOnComplete: { type: 'boolean', description: 'Notify on completion (default true)' },
            },
            required: ['goal'],
        },
        handler: async ({
            goal,
            runAt = '',
            delayMinutes = null,
            cron: cronExpr = '',
            name = '',
            priority = 'NORMAL',
            expectedOutputs = [],
            notifyOnComplete = true,
        } = {}) => {
            if (!goal || !String(goal).trim()) throw new Error('goal is required.');
            const goalWithCwd = `Working directory: ${process.cwd()}\n${String(goal).trim()}`;

            // Recurring cron schedule -> stored in config.json autonomous.schedules
            if (cronExpr && String(cronExpr).trim()) {
                const expr = String(cronExpr).trim();
                if (!cron.validate(expr)) {
                    throw new Error(`Invalid 5-field cron expression: "${expr}"`);
                }
                const cfg = loadConfig();
                const auto = cfg.autonomous || {};
                const schedules = Array.isArray(auto.schedules) ? [...auto.schedules] : [];
                const id = (name ? String(name).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-') : '')
                    || `chat-cron-${Date.now().toString(36)}`;
                const job = {
                    id,
                    enabled: true,
                    cron: expr,
                    goal: goalWithCwd,
                    notifyOnComplete: notifyOnComplete !== false,
                };
                schedules.push(job);
                saveConfig({
                    autonomous: {
                        ...auto,
                        enabled: true,
                        schedules,
                    },
                });
                const reloaded = reloadDaemonSafe();
                return {
                    ok: true,
                    type: 'recurring-cron',
                    id,
                    cron: expr,
                    daemonReloaded: reloaded,
                    note: reloaded
                        ? 'Recurring schedule is active in the running daemon.'
                        : 'Saved to config.json. Make sure `veril daemon start` is running so it fires on schedule.',
                };
            }

            // One-shot scheduled task -> stored in data/scheduled-tasks.json
            let targetIso = '';
            if (runAt && String(runAt).trim()) {
                const d = new Date(String(runAt).trim());
                if (Number.isNaN(d.getTime())) throw new Error(`Invalid runAt timestamp: "${runAt}"`);
                targetIso = d.toISOString();
            } else if (typeof delayMinutes === 'number' && delayMinutes > 0) {
                targetIso = new Date(Date.now() + delayMinutes * 60 * 1000).toISOString();
            } else {
                throw new Error('Provide either `runAt` (ISO timestamp), `delayMinutes` (number > 0), or `cron` (5-field expression).');
            }

            const saved = scheduledStore.addScheduledTask({
                goal: goalWithCwd,
                runAt: targetIso,
                priority,
                expectedOutputs,
                notifyOnComplete,
                cwd: process.cwd(),
                source: 'chat-schedule',
            });
            const reloaded = reloadDaemonSafe();

            return {
                ok: true,
                type: 'one-shot',
                scheduleId: saved.id,
                runAt: saved.runAt,
                runAtLocal: new Date(saved.runAt).toLocaleString('id-ID'),
                expectedOutputs: saved.expectedOutputs,
                daemonActive: reloaded,
                note: reloaded
                    ? 'One-shot task scheduled and monitored by the running daemon.'
                    : 'Scheduled in data/scheduled-tasks.json. Make sure `veril daemon start` is running so it executes automatically at the scheduled time.',
            };
        },
    });

    registry.register({
        name: 'list_autonomous_tasks',
        description: 'List pending one-shot scheduled tasks, recurring cron schedules, and recent autonomous queue tasks.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                limit: { type: 'number', description: 'Max queue tasks to return (default 15)' },
            },
        },
        handler: async ({ limit = 15 } = {}) => {
            const cfg = loadConfig();
            const cronSchedules = (cfg.autonomous?.schedules || []).map(s => ({
                id: s.id,
                enabled: s.enabled !== false,
                cron: s.cron,
                goal: String(s.goal || '').slice(0, 140),
            }));
            const scheduledOneShot = scheduledStore.listScheduledTasks({ includeDone: false }).map(t => ({
                id: t.id,
                runAt: t.runAt,
                runAtLocal: new Date(t.runAt).toLocaleString('id-ID'),
                goal: t.goal.slice(0, 140),
                expectedOutputs: t.expectedOutputs,
            }));
            const queueTasks = taskQueue.list(Math.min(Number(limit) || 15, 50)).map(t => ({
                id: t.id,
                state: t.state,
                priority: t.priority,
                source: t.source,
                goal: String(t.goal || '').slice(0, 140),
                createdAt: t.createdAt,
            }));
            return {
                scheduledOneShot,
                cronSchedules,
                queueTasks,
            };
        },
    });

    registry.register({
        name: 'cancel_autonomous_task',
        description: 'Cancel a pending one-shot scheduled task, remove a recurring cron schedule, or cancel a queued/running autonomous task by ID.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Task ID, one-shot schedule ID (sched_...), or cron schedule ID' },
                reason: { type: 'string', description: 'Optional cancellation reason' },
            },
            required: ['id'],
        },
        handler: async ({ id, reason = 'Cancelled via chat' } = {}) => {
            const targetId = String(id || '').trim();
            if (!targetId) throw new Error('id is required.');

            // 1. Try one-shot scheduled task
            if (scheduledStore.cancelScheduledTask(targetId)) {
                return { ok: true, kind: 'one-shot', id: targetId, status: 'cancelled' };
            }

            // 2. Try recurring cron schedule in config.json
            const cfg = loadConfig();
            const auto = cfg.autonomous || {};
            const schedules = Array.isArray(auto.schedules) ? auto.schedules : [];
            const nextSchedules = schedules.filter(s => s.id !== targetId);
            if (nextSchedules.length !== schedules.length) {
                saveConfig({ autonomous: { ...auto, schedules: nextSchedules } });
                reloadDaemonSafe();
                return { ok: true, kind: 'recurring-cron', id: targetId, status: 'removed' };
            }

            // 3. Try autonomous task queue
            const task = taskQueue.cancel(targetId, reason);
            return { ok: true, kind: 'queue-task', id: task.id, state: task.state };
        },
    });
}

module.exports = { registerAutonomousTools };
