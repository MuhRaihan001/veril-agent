'use strict';

const express = require('express');
const { loadConfig, saveConfig } = require('../src/agents/utils/config');
const { daemon } = require('../src/autonomous/daemon');
const { taskQueue } = require('../src/autonomous/task-queue');
const scheduledStore = require('../src/autonomous/scheduled-store');

const router = express.Router();

router.get('/status', (req, res) => {
    res.json(daemon.getStatus());
});

router.post('/run', (req, res) => {
    const {
        goal,
        source = 'api',
        notifyOnComplete = true,
        maxSteps,
        priority = 'NORMAL',
        deadline = null,
        maxRetries = 3,
        expectedOutputs = [],
        decompose,
    } = req.body || {};
    if (!goal || !String(goal).trim()) {
        return res.status(400).json({ error: 'goal is required' });
    }
    const task = taskQueue.enqueue({
        goal,
        source,
        notifyOnComplete,
        maxSteps,
        priority,
        deadline,
        maxRetries,
        expectedOutputs,
        decompose,
    });
    res.status(202).json({ ok: true, task });
});

router.get('/tasks', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const filters = {
        ...(req.query.state ? { state: req.query.state } : {}),
        ...(req.query.priority ? { priority: req.query.priority } : {}),
    };
    const cfg = loadConfig();
    const cronSchedules = (cfg.autonomous?.schedules || []).filter(s => s && s.enabled !== false);
    const scheduledOneShot = scheduledStore.listScheduledTasks({ includeDone: false });
    res.json({
        stats: taskQueue.stats(),
        tasks: taskQueue.list(limit, filters),
        scheduledOneShot,
        cronSchedules,
    });
});

router.post('/scheduled/:id/cancel', (req, res) => {
    const id = req.params.id;
    if (scheduledStore.cancelScheduledTask(id)) {
        return res.json({ ok: true, kind: 'one-shot', id });
    }
    const cfg = loadConfig();
    const auto = cfg.autonomous || {};
    const schedules = Array.isArray(auto.schedules) ? auto.schedules : [];
    const next = schedules.filter(s => s.id !== id);
    if (next.length !== schedules.length) {
        saveConfig({ autonomous: { ...auto, schedules: next } });
        daemon.reloadTriggers();
        return res.json({ ok: true, kind: 'cron', id });
    }
    return res.status(404).json({ error: 'Scheduled task not found' });
});

router.get('/tasks/:id', (req, res) => {
    const task = taskQueue.get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json(task);
});

router.get('/tasks/:id/history', (req, res) => {
    const history = taskQueue.getHistory(req.params.id);
    if (!history) return res.status(404).json({ error: 'Task not found' });
    res.json({ taskId: req.params.id, history });
});

router.get('/tasks/:id/checkpoints', (req, res) => {
    const checkpoints = taskQueue.getCheckpoints(req.params.id);
    if (!checkpoints) return res.status(404).json({ error: 'Task not found' });
    res.json({ taskId: req.params.id, checkpoints });
});

router.post('/tasks/:id/cancel', (req, res) => {
    try {
        const task = taskQueue.cancel(req.params.id, req.body?.reason || 'Cancelled via API');
        res.json({ ok: true, task });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 409).json({ error: err.message });
    }
});

router.post('/tasks/:id/retry', (req, res) => {
    try {
        const task = taskQueue.retry(req.params.id, {
            reason: req.body?.reason || 'Retried via API',
            resetRetries: req.body?.resetRetries !== false,
        });
        res.json({ ok: true, task });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 409).json({ error: err.message });
    }
});

router.post('/tasks/:id/pause', (req, res) => {
    try {
        const task = taskQueue.pause(req.params.id, req.body?.reason || 'Paused via API');
        res.json({ ok: true, task });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 409).json({ error: err.message });
    }
});

router.post('/tasks/:id/resume', (req, res) => {
    try {
        const task = taskQueue.resume(req.params.id, req.body?.reason || 'Resumed via API');
        res.json({ ok: true, task });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 409).json({ error: err.message });
    }
});

router.post('/emergency-stop', (req, res) => {
    const result = taskQueue.emergencyStop(req.body?.reason || 'Emergency stop triggered via API');
    res.json({ ok: true, ...result });
});

router.post('/reload', async (req, res) => {
    daemon.reloadTriggers();
    res.json({ ok: true, status: daemon.getStatus() });
});

module.exports = router;
