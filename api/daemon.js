'use strict';

const express = require('express');
const { daemon } = require('../src/autonomous/daemon');
const bgDaemon = require('../src/autonomous/background');
const dbg = require('../src/autonomous/logger');

const router = express.Router();

router.get('/logs', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 120, 300);
    const tag = req.query.tag ? String(req.query.tag) : null;
    const level = req.query.level ? String(req.query.level) : null;
    res.json({
        logs: dbg.getRecentLogs({ limit, tag, level }),
        status: daemon.getStatus(),
    });
});

router.delete('/logs', (req, res) => {
    dbg.clearLogs();
    res.json({ ok: true });
});

router.get('/background', (req, res) => {
    res.json(bgDaemon.getBackgroundStatus());
});

router.post('/autostart', (req, res) => {
    try {
        const enabled = Boolean(req.body?.enabled);
        const result = bgDaemon.setAutoStart(enabled);
        dbg.ok('DAEMON', `Auto-start on Windows boot ${enabled ? 'ENABLED' : 'DISABLED'}`);
        res.json({ ...result, status: bgDaemon.getBackgroundStatus() });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

module.exports = router;
