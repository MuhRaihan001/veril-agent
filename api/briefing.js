'use strict';

const express = require('express');
const { loadConfig, saveConfig } = require('../src/agents/utils/config');
const { daemon } = require('../src/autonomous/daemon');
const { generateAllMorningBriefings, runMorningBriefing, getMorningBriefingConfig } = require('../src/projects/morning-briefing');

const router = express.Router();

router.get('/morning', (req, res) => {
    try {
        const sinceHours = Math.min(Math.max(Number(req.query.sinceHours) || 24, 1), 168);
        const result = generateAllMorningBriefings({
            sinceHours,
            projectId: req.query.projectId || null,
            query: req.query.q || '',
        });
        res.json({ ok: true, ...result, config: getMorningBriefingConfig() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/morning/run', async (req, res) => {
    try {
        const { sinceHours = 24, notify: shouldNotify = true, projectId = null, query = '' } = req.body || {};
        const result = await runMorningBriefing({
            sinceHours: Number(sinceHours) || 24,
            notifyChannels: Boolean(shouldNotify),
            projectId,
            query,
        });
        res.json({ ok: true, ...result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/morning/config', (req, res) => {
    try {
        const { enabled, cron: cronExpr, sinceHours, notify: shouldNotify } = req.body || {};
        const cfg = loadConfig();
        const prevAuto = cfg.autonomous || {};
        const prevMb = getMorningBriefingConfig();
        const nextMb = {
            enabled: enabled !== undefined ? Boolean(enabled) : prevMb.enabled,
            cron: cronExpr ? String(cronExpr).trim() : prevMb.cron,
            sinceHours: Number(sinceHours) ? Math.min(Math.max(Number(sinceHours), 1), 168) : prevMb.sinceHours,
            notify: shouldNotify !== undefined ? Boolean(shouldNotify) : prevMb.notify,
        };
        saveConfig({ autonomous: { ...prevAuto, morningBriefing: nextMb } });
        daemon.reloadTriggers();
        res.json({ ok: true, config: nextMb });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

module.exports = router;
